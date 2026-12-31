const assert = require("node:assert");
const { scenario, strings, texts, state, until, settle, CIRCULATION, RETURNS } = require("./helpers.js");

const CIRC_FORM = `<form id="mainform"><fieldset id="circ_circulation_issue"><input id="barcode" name="barcode"></fieldset></form>`;
const RETURN_FORM = `<form><fieldset id="circ_returns_checkin"><input id="barcode" name="barcode"></fieldset></form>`;
const unsecure = barcode => ({ events: [{ action: "unsecure", barcode }] });
const secure = barcode => ({ events: [{ action: "secure", barcode }] });
const tagCalls = mock => mock.calls.filter(c => c.path === "/SetTagSecurity").map(c => [c.body.tagId, c.body.isSecured]);
const book = (mock, id, ...tags) => mock.place({ id, tags: tags.length ? tags : [`${id}-T`] });

scenario("station off: no requests, and the switch offers to activate", async ({ mock, open }) => {
    book(mock, "B1");
    const { window, client } = open(CIRCULATION, CIRC_FORM, unsecure("B1"), { station: false });
    await client.start();
    assert.deepStrictEqual(window.requests, []);
    assert.strictEqual(state(window), "off");
    assert.strictEqual(window.document.getElementById("padlocker-toggle").textContent, "Activate");
});

scenario("the switch turns the station on and off", async ({ mock, open }) => {
    const { window, client } = open(CIRCULATION, CIRC_FORM, {}, { station: false });
    await client.start();
    const toggle = window.document.getElementById("padlocker-toggle");
    assert.strictEqual(toggle.type, "button");
    toggle.click();
    await until(() => state(window) === "connected", "connected");
    assert.strictEqual(window.localStorage.getItem("PadLockerActive"), "true");
    assert.ok(mock.calls.some(c => c.path === "/connectReader"));
    assert.strictEqual(toggle.textContent, "Deactivate");
    toggle.click();
    assert.strictEqual(window.localStorage.getItem("PadLockerActive"), "false");
    assert.strictEqual(state(window), "off");
});

scenario("checkout unsecures only the issued item's tags", async ({ mock, open }) => {
    book(mock, "B1", "A", "B");
    book(mock, "B2", "C");
    const { window, client } = open(CIRCULATION, CIRC_FORM, unsecure("B1"));
    await client.start();
    assert.deepStrictEqual(tagCalls(mock), [["A", false], ["B", false]]);
    assert.deepStrictEqual(texts(window, "success"), ["Item B1 unsecured"]);
    // Two books are on the pad: that is warned about, the change itself is not.
    assert.deepStrictEqual(texts(window, "warning"), ["More than one item is on the pad."]);
    assert.strictEqual(window.sessionStorage.getItem("padlockerPending"), "[]");
});

scenario("each page only applies its own kind of event", async ({ mock, open }) => {
    book(mock, "B1");
    await open(CIRCULATION, CIRC_FORM, secure("B1")).client.start();
    await open(RETURNS, RETURN_FORM, unsecure("B1")).client.start();
    await open("/cgi-bin/koha/mainpage.pl", "", unsecure("B1")).client.start();
    assert.deepStrictEqual(tagCalls(mock), []);
});

scenario("checkin secures every tag", async ({ mock, open }) => {
    book(mock, "B1", "A", "B");
    const { window, client } = open(RETURNS, RETURN_FORM, secure("B1"));
    await client.start();
    assert.deepStrictEqual(tagCalls(mock), [["A", true], ["B", true]]);
    assert.deepStrictEqual(texts(window, "success"), ["Item B1 secured"]);
});

scenario("item not on the pad: warn and change nothing", async ({ mock, open }) => {
    book(mock, "OTHER");
    const { window, client } = open(CIRCULATION, CIRC_FORM, unsecure("B1"));
    await client.start();
    assert.deepStrictEqual(tagCalls(mock), []);
    assert.deepStrictEqual(texts(window, "warning"), ["Item B1 is not on the pad. Its security was not changed."]);
    assert.strictEqual(window.sessionStorage.getItem("padlockerPending"), "[]");
});

for (const [name, arrange] of [
    ["one tag fails", mock => { book(mock, "B1", "A"); mock.fail("/SetTagSecurity", "error"); }],
    ["no tags", mock => mock.place({ id: "B1", tags: [] })],
    ["unreadable reply", mock => { book(mock, "B1"); mock.fail("/GetItems", "garbage"); }],
    ["error reply", mock => { book(mock, "B1"); mock.fail("/GetItems", "error"); }],
]) {
    scenario(`${name}: warning, never success`, async ({ mock, open }) => {
        arrange(mock);
        const { window, client } = open(CIRCULATION, CIRC_FORM, unsecure("B1"));
        await client.start();
        assert.deepStrictEqual(texts(window, "success"), []);
        assert.deepStrictEqual(texts(window, "warning"), ["Could not change the security of item B1."]);
    });
}

scenario("a hanging service is given up on after 5 s", async ({ t, mock, open }) => {
    mock.fail("/connectReader", "hang");
    mock.fail("/GetItems", "hang");
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { window, client } = open(CIRCULATION, CIRC_FORM, unsecure("B1"));
    const started = client.start();
    assert.strictEqual(state(window), "checking");
    await until(() => mock.calls.length === 1, "connectReader");
    t.mock.timers.tick(5000);
    await until(() => window.requests.some(u => u.endsWith("/GetItems")), "GetItems");
    t.mock.timers.tick(5000);
    await started;
    assert.strictEqual(state(window), "disconnected");
    assert.deepStrictEqual(texts(window, "warning"), ["Could not change the security of item B1."]);
});

scenario("a change left unfinished by the last page is reported once", async ({ open }) => {
    const storage = { padlockerPending: JSON.stringify([{ action: "unsecure", barcode: "B0" }]) };
    const { window, client } = open("/cgi-bin/koha/mainpage.pl", "", {}, { storage });
    await client.start();
    assert.deepStrictEqual(texts(window, "warning"), [
        "The security of item B0 may not have changed. Check it on the pad.",
    ]);
    assert.strictEqual(window.sessionStorage.getItem("padlockerPending"), "[]");
});

scenario("leaving the page mid-change keeps it pending for the next page", async ({ mock, open }) => {
    book(mock, "B1");
    mock.fail("/SetTagSecurity", "error");
    const { window, client } = open(CIRCULATION, CIRC_FORM, unsecure("B1"));
    const started = client.start();
    assert.match(window.sessionStorage.getItem("padlockerPending"), /B1/, "recorded before any reply");
    window.dispatchEvent(new window.Event("pagehide"));
    await started;
    assert.match(window.sessionStorage.getItem("padlockerPending"), /B1/);
});

const onReturns = async (open, marker, data) => {
    const { window, client } = open(RETURNS, marker + RETURN_FORM, { scannedBarcode: "B1", ...data });
    await client.start();
    return window;
};
const NOT_ISSUED = `<p class="problem ret_notissued">Non prêté.</p>`;
const REFUSED = {
    lost: `<p class="problem ret_blocked">x</p>`,
    "wrong library": `<div id="wrong-branch-modal">x</div>`,
    "data corrupted": `<p class="problem ret_datacorrupt">x</p>`,
};

scenario("not on loan: the scanned item is secured, whatever the message says", async ({ mock, open }) => {
    book(mock, "B1", "A");
    await onReturns(open, NOT_ISSUED);
    assert.deepStrictEqual(tagCalls(mock), [["A", true]]);
});

for (const [name, marker] of Object.entries(REFUSED)) {
    scenario(`refused (${name}): secured only when the setting is on`, async ({ mock, open }) => {
        book(mock, "B1", "A");
        await onReturns(open, marker);
        assert.deepStrictEqual(tagCalls(mock), []);
        await onReturns(open, marker, { refusedSecure: true });
        assert.deepStrictEqual(tagCalls(mock), [["A", true]]);
    });
}

scenario("withdrawn counts as refused only when Koha blocks it", async ({ mock, open }) => {
    book(mock, "B1", "A");
    const marker = `<p class="problem ret_withdrawn">x</p>`;
    await onReturns(open, marker, { refusedSecure: true });
    assert.deepStrictEqual(tagCalls(mock), []);
    await onReturns(open, marker, { refusedSecure: true, blockWithdrawn: true });
    assert.deepStrictEqual(tagCalls(mock), [["A", true]]);
});

scenario("both markers, shown twice: secured once", async ({ mock, open }) => {
    book(mock, "B1", "A");
    await onReturns(open, NOT_ISSUED + NOT_ISSUED + REFUSED.lost, { refusedSecure: true });
    assert.deepStrictEqual(tagCalls(mock), [["A", true]]);
});

scenario("markers mean nothing on the checkout page", async ({ mock, open }) => {
    book(mock, "B1", "A");
    const { client } = open(CIRCULATION, NOT_ISSUED + CIRC_FORM, { scannedBarcode: "B1", refusedSecure: true });
    await client.start();
    assert.deepStrictEqual(tagCalls(mock), []);
});

scenario("status sits in the circulation forms, and only appears elsewhere for a warning", async ({ open }) => {
    for (const [path, html, anchor] of [
        [CIRCULATION, CIRC_FORM, "circ_circulation_issue"],
        [RETURNS, RETURN_FORM, "circ_returns_checkin"],
    ]) {
        const { window, client } = open(path, html);
        await client.start();
        assert.ok(window.document.querySelector(`#${anchor} #padlocker-status`), anchor);
        assert.ok(window.document.querySelector(`#${anchor} #padlocker-messages`), anchor);
    }
    const { window, client } = open("/cgi-bin/koha/mainpage.pl");
    await client.start();
    assert.strictEqual(window.document.getElementById("padlocker-status"), null);
    assert.strictEqual(window.document.getElementById("padlocker-messages"), null);
});

scenario("French strings are shown", async ({ open }) => {
    const { window, client } = open(CIRCULATION, CIRC_FORM, { strings: strings("fr-FR") });
    await client.start();
    await settle();
    assert.match(window.document.getElementById("padlocker-status").textContent, /Connectée/);
});

for (const path of [CIRCULATION, RETURNS, "/cgi-bin/koha/circ/checkin.pl"]) {
    scenario(`unsupported Koha: a warning on ${path}, and nothing else`, async ({ mock, open }) => {
        book(mock, "B1");
        const { window, client } = open(path, CIRC_FORM, { unsupported: true, url: undefined, events: undefined });
        await client.start();
        await settle();
        assert.deepStrictEqual(texts(window, "warning"), [strings("en").unsupported_koha]);
        assert.deepStrictEqual(window.requests, []);
        assert.strictEqual(window.document.getElementById("padlocker-status"), null);
        assert.strictEqual(window.document.body.firstChild.id, "padlocker-messages", "outside what the page may redraw");
    });
}

scenario("unsupported Koha: nothing on other pages", async ({ open }) => {
    const { window, client } = open("/cgi-bin/koha/mainpage.pl", "", { unsupported: true });
    await client.start();
    assert.strictEqual(window.document.getElementById("padlocker-messages"), null);
});
