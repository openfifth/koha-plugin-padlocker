/*
 * PadLocker staff client.
 *
 * Talks to the PadLocker service on the workstation: secures or unsecures the
 * items Koha has just checked in or out, and reads what is placed on the pad.
 * The plugin supplies the settings, strings and this request's circulation
 * events in the #padlocker-data element.
 */
(function (root) {
    "use strict";

    const ACTIVE_KEY = "PadLockerActive"; // localStorage: is the pad used on this computer
    const PENDING_KEY = "padlockerPending"; // sessionStorage: changes not yet confirmed
    const ACTIVE_UNTIL_KEY = "padlockerActiveUntil"; // sessionStorage: poll fast until then
    const TIMEOUT = 5000;
    const RETRY = 5000;
    const ACTIVE_FOR = 10000;

    // The only fields a barcode from the pad is ever typed into.
    const SEARCH_BOXES = "#ret_barcode, #ren_barcode, #findborrower, #search-form, #cat_search";

    function create({ window: w, data, navigate = url => w.location.assign(url) }) {
        const doc = w.document;
        const path = w.location.pathname;
        const onCheckout = path.endsWith("/circ/circulation.pl");
        const onCheckin = path.endsWith("/circ/returns.pl");
        let leaving = false;
        let status, toggle, messages, tooMany;
        let timer, run = 0; // the current polling loop
        let firstRead = true;
        let known = null; // the id of the item last seen alone on the pad

        const text = (key, values = {}) =>
            (data.strings[key] ?? key).replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all);
        const isActive = () => w.localStorage.getItem(ACTIVE_KEY) === "true";

        // --- the service ---

        async function request(endpoint, options = {}) {
            const controller = new w.AbortController();
            const timer = w.setTimeout(() => controller.abort(), TIMEOUT);
            try {
                const response = await w.fetch(data.url + endpoint, { ...options, signal: controller.signal });
                if (!response.ok) throw new Error(`${endpoint}: ${response.status}`);
                return endpoint === "/connectReader" || endpoint === "/SetTagSecurity" ? null : await response.json();
            } finally {
                w.clearTimeout(timer);
            }
        }

        const post = (endpoint, body) =>
            request(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: body && JSON.stringify(body),
                keepalive: true, // let a change finish if the page is left
            });

        async function getItems() {
            const items = (await request("/GetItems"))?.GetItemsResult;
            if (!Array.isArray(items)) throw new Error("/GetItems: unexpected reply");
            return items;
        }

        async function connect() {
            showState("checking");
            let connected = false;
            try {
                await post("/connectReader");
                connected = (await request("/IsConnected"))?.IsConnectedResult === true;
            } catch (error) {
                w.console.warn("PadLocker:", error);
            }
            if (isActive()) showState(connected ? "connected" : "disconnected");
            return connected;
        }

        // --- the status widget and messages ---

        const anchor = () =>
            (onCheckout && doc.getElementById("circ_circulation_issue")) ||
            (onCheckin && doc.getElementById("circ_returns_checkin")) ||
            null;

        function element(tag, attributes = {}, content = "") {
            const node = doc.createElement(tag);
            Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
            node.textContent = content;
            return node;
        }

        function messageBox() {
            if (!messages) {
                messages = element("div", { id: "padlocker-messages", role: "status" });
                const parent = anchor() || doc.querySelector("main") || doc.body;
                parent.insertBefore(messages, status?.parentNode === parent ? status.nextSibling : parent.firstChild);
            }
            return messages;
        }

        function message(type, key, values) {
            const classes = type === "success" ? "alert alert-success" : "alert alert-warning audio-alert-warning";
            const node = element("div", { class: `padlocker-${type} ${classes}` }, text(key, values));
            messageBox().appendChild(node);
            return node;
        }

        function addWidget() {
            const parent = anchor();
            if (!parent) return;
            status = element("div", { id: "padlocker-status" });
            status.append(element("strong", {}, text("pad_label")), " ", element("span"), " ");
            toggle = element("button", { type: "button", id: "padlocker-toggle", class: "btn btn-default btn-xs" });
            toggle.addEventListener("click", switchStation);
            status.appendChild(toggle);
            parent.insertBefore(status, parent.firstChild);
            messageBox();
        }

        function showState(state) {
            if (!status) return;
            status.dataset.state = state;
            status.querySelector("span").textContent = text(`status_${state}`);
            toggle.textContent = text(isActive() ? "deactivate" : "activate");
        }

        async function switchStation() {
            const activate = !isActive();
            w.localStorage.setItem(ACTIVE_KEY, String(activate));
            doc.getElementById("barcode")?.focus();
            stop();
            if (activate) {
                await startPolling();
            } else {
                showState("off");
            }
        }

        // --- changing security ---

        function pending() {
            try {
                const list = JSON.parse(w.sessionStorage.getItem(PENDING_KEY));
                return Array.isArray(list) ? list : [];
            } catch {
                return [];
            }
        }

        const storePending = list => w.sessionStorage.setItem(PENDING_KEY, JSON.stringify(list));

        const settled = ({ action, barcode }) =>
            storePending(pending().filter(e => e.action !== action || e.barcode !== barcode));

        // Changes the previous page started but never saw finish.
        function reportUnfinished() {
            pending().forEach(({ barcode }) => message("warning", "change_unknown", { barcode }));
            storePending([]);
        }

        // What this page has to do: the events Koha reported, plus what only the
        // checkin page's messages show. Ids and classes only, as text is translated.
        function changes() {
            const wanted = onCheckout ? "unsecure" : onCheckin ? "secure" : null;
            const list = data.events.filter(e => e.action === wanted);

            if (onCheckin && data.scannedBarcode) {
                const shows = selector => doc.querySelector(selector) !== null;
                const refused =
                    shows("#wrong-branch-modal, .ret_blocked, .ret_datacorrupt") ||
                    (data.blockWithdrawn && shows(".ret_withdrawn"));
                if (shows(".ret_notissued") || (data.refusedSecure && refused)) {
                    list.push({ action: "secure", barcode: data.scannedBarcode });
                }
            }

            return list.filter((e, i) => list.findIndex(o => o.action === e.action && o.barcode === e.barcode) === i);
        }

        // Change every tag of the item with this barcode, and of no other item.
        async function change({ action, barcode }) {
            const secure = action === "secure";
            const item = (await getItems()).find(i => String(i.Id).trim() === barcode);
            if (!item) return message("warning", "not_on_pad", { barcode });

            const tags = Array.isArray(item.Tags) ? item.Tags.map(tag => tag?.Id).filter(Boolean) : [];
            if (!tags.length || tags.length !== item.Tags.length) throw new Error(`no usable tags for ${barcode}`);

            const results = await Promise.allSettled(
                tags.map(tagId => post("/SetTagSecurity", { tagId, isSecured: secure }))
            );
            const failed = results.find(result => result.status === "rejected");
            if (failed) throw failed.reason;

            message("success", secure ? "secured" : "unsecured", { barcode });
        }

        async function apply(event) {
            try {
                await change(event);
                settled(event);
            } catch (error) {
                w.console.warn("PadLocker:", error);
                // Leaving the page aborts requests: let the next page report it.
                if (leaving) return;
                message("warning", "change_failed", { barcode: event.barcode });
                settled(event);
            }
        }

        // --- reading the pad ---

        function acceptsPad(field) {
            if (!field?.form) return false;
            if (field.id === "barcode") return onCheckout || onCheckin;
            if (field.matches(SEARCH_BOXES)) return true;
            return (
                field.name === "q" && new w.URL(field.form.action).pathname.endsWith("/catalogue/search.pl")
            );
        }

        async function openPatron(card) {
            try {
                const response = await w.fetch(
                    `/api/v1/patrons?cardnumber=${encodeURIComponent(card)}&_match=exact`,
                    { headers: { Accept: "application/json" } }
                );
                const patrons = response.ok ? await response.json() : [];
                if (patrons.length === 1) {
                    return navigate(
                        `/cgi-bin/koha/circ/circulation.pl?borrowernumber=${encodeURIComponent(patrons[0].patron_id)}`
                    );
                }
            } catch (error) {
                w.console.warn("PadLocker:", error);
            }
            message("warning", "patron_not_found", { card });
        }

        // Act once on each item newly placed alone on the pad.
        async function handle(items) {
            if (items.length > 1) {
                tooMany ||= message("warning", "too_many");
                return;
            }
            tooMany?.remove();
            tooMany = null;
            if (!items.length) {
                known = null;
                return;
            }

            const id = String(items[0].Id).trim();
            if (id === known) return;
            known = id;
            if (firstRead) return; // it was there when the page loaded

            w.sessionStorage.setItem(ACTIVE_UNTIL_KEY, String(w.Date.now() + ACTIVE_FOR));

            // Recorded as seen above, so an item ignored now stays ignored.
            const field = doc.activeElement;
            if (doc.hidden || (data.requiresFocus && !doc.hasFocus()) || !acceptsPad(field)) return;

            if (items[0].Type === "Person") return openPatron(id);
            field.value = id;
            field.form.requestSubmit();
        }

        function delay() {
            const active = w.Date.now() < Number(w.sessionStorage.getItem(ACTIVE_UNTIL_KEY));
            return 1000 / (active ? data.activeFrequency : data.idleFrequency);
        }

        function schedule(current, connected) {
            if (current !== run) return;
            timer = w.setTimeout(() => poll(current, connected), connected ? delay() : RETRY);
        }

        // One read, then the next is scheduled: reads never overlap.
        async function poll(current, connected) {
            if (current !== run) return;
            if (!isActive()) return showState("off");

            if (!connected) connected = await connect();
            if (connected && current === run) {
                try {
                    const items = await getItems();
                    if (current !== run) return;
                    await handle(items);
                    firstRead = false;
                } catch (error) {
                    w.console.warn("PadLocker:", error);
                    connected = false;
                    showState("disconnected");
                }
            }
            schedule(current, connected);
        }

        // Connect (unless already done) and read until stopped.
        async function startPolling(connected) {
            const current = ++run;
            firstRead = true;
            if (connected === false) return schedule(current, false);
            await poll(current, connected);
        }

        // A Koha the plugin cannot secure items on: say so where the pad would
        // be used, and do nothing else. The warning goes outside the page's own
        // content, which may be redrawn.
        function warnUnsupported() {
            if (!onCheckout && !onCheckin && !path.endsWith("/circ/checkin.pl")) return;
            messages = element("div", { id: "padlocker-messages", role: "status" });
            doc.body.insertBefore(messages, doc.body.firstChild);
            message("warning", "unsupported_koha");
        }

        async function start() {
            if (data.unsupported) return warnUnsupported();
            w.addEventListener("pagehide", () => (leaving = true));
            addWidget();
            reportUnfinished();
            if (!isActive()) return showState("off");

            const events = changes();
            // Recorded before the first request, in case the page is left at once.
            storePending(events);
            const connected = await connect();
            for (const event of events) await apply(event);
            await startPolling(connected);
        }

        function stop() {
            run++;
            w.clearTimeout(timer);
        }

        return { start, stop };
    }

    const PadLocker = { create };

    if (typeof module !== "undefined" && module.exports) {
        module.exports = PadLocker;
    } else {
        const boot = () => {
            const element = root.document.getElementById("padlocker-data");
            if (element) PadLocker.create({ window: root, data: JSON.parse(element.textContent) }).start();
        };
        if (root.document.readyState === "loading") {
            root.document.addEventListener("DOMContentLoaded", boot);
        } else {
            boot();
        }
    }
})(typeof window !== "undefined" ? window : globalThis);
