const assert = require("node:assert");
const { scenario, texts, state, until, settle, CIRCULATION, RETURNS } = require("./helpers.js");

const BOXES = ["ret_barcode", "ren_barcode", "findborrower", "search-form", "cat_search"];
const FORM = `
    <form><fieldset id="circ_circulation_issue"><input id="barcode" name="barcode"></fieldset></form>
    ${BOXES.map(id => `<form><input id="${id}" name="${id}"></form>`).join("")}
    <form action="/cgi-bin/koha/catalogue/search.pl"><input id="advanced" name="q"></form>
    <form action="/cgi-bin/koha/authorities/authorities-home.pl"><input id="other_q" name="q"></form>
    <form><input id="title" name="title"><textarea id="note" name="note"></textarea></form>`;

const reads = window => window.requests.filter(u => u.endsWith("/GetItems")).length;
const focus = (window, id) => window.document.getElementById(id).focus();
const book = (mock, id) => mock.place({ id, tags: [`${id}-T`] });
const card = (mock, id) => mock.place({ id, type: "Person", tags: ["P"] });

// A started client on a page, with timers under the test's control.
async function running({ t, mock, open }, { path = CIRCULATION, data = {}, focused = "barcode", options } = {}) {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000000 });
    const { window, client } = open(path, FORM, data, options);
    if (focused) focus(window, focused);
    await client.start();
    // Advance time and wait for the reads it causes.
    const poll = async (ms = 1000) => {
        const before = reads(window);
        t.mock.timers.tick(ms);
        await until(() => reads(window) > before, "a read");
        await settle(20);
    };
    return { window, client, poll };
}

const values = window => window.submitted.map(form => Object.values(form)[0]);

scenario("an item already on the pad at page load is left alone", async ctx => {
    book(ctx.mock, "B1");
    const { window, poll } = await running(ctx);
    await poll();
    assert.deepStrictEqual(values(window), []);
});

scenario("a newly placed item is submitted once, until replaced", async ctx => {
    const { window, poll } = await running(ctx);
    book(ctx.mock, "B1");
    await poll();
    assert.deepStrictEqual(values(window), ["B1"]);
    await poll();
    assert.deepStrictEqual(values(window), ["B1"]);
    ctx.mock.remove("B1");
    await poll();
    book(ctx.mock, "B1");
    await poll();
    assert.deepStrictEqual(values(window), ["B1", "B1"]);
});

scenario("barcode, patron and catalogue search boxes accept the pad", async ctx => {
    const { window, poll } = await running(ctx, { focused: null });
    const allowed = ["barcode", ...BOXES, "advanced"];
    for (const id of allowed) {
        focus(window, id);
        book(ctx.mock, id);
        await poll();
        assert.strictEqual(window.document.getElementById(id).value, id, id);
        ctx.mock.remove(id);
        await poll();
    }
    assert.strictEqual(window.submitted.length, allowed.length);
});

scenario("nothing else is typed into", async ctx => {
    const { window, poll } = await running(ctx, { focused: null });
    for (const id of [null, "title", "note", "other_q"]) {
        if (id) focus(window, id);
        book(ctx.mock, `B-${id}`);
        await poll();
        ctx.mock.remove(`B-${id}`);
        await poll();
    }
    assert.deepStrictEqual(values(window), []);
    assert.strictEqual(window.document.getElementById("title").value, "");
});

scenario("a box called barcode elsewhere is not a circulation box", async ctx => {
    const { window, poll } = await running(ctx, { path: "/cgi-bin/koha/tools/inventory.pl" });
    book(ctx.mock, "B1");
    await poll();
    assert.deepStrictEqual(values(window), []);
});

scenario("an ignored item is not submitted when a box gets focus later", async ctx => {
    const { window, poll } = await running(ctx, { focused: "title" });
    book(ctx.mock, "B1");
    await poll();
    focus(window, "barcode");
    await poll();
    assert.deepStrictEqual(values(window), []);
});

scenario("nothing happens in a hidden tab", async ctx => {
    const { window, poll } = await running(ctx);
    Object.defineProperty(window.document, "hidden", { get: () => true });
    book(ctx.mock, "B1");
    await poll();
    assert.deepStrictEqual(values(window), []);
});

for (const requiresFocus of [true, false]) {
    scenario(`window without focus, requiresFocus ${requiresFocus}`, async ctx => {
        const { window, poll } = await running(ctx, { data: { requiresFocus } });
        window.document.hasFocus = () => false;
        book(ctx.mock, "B1");
        await poll();
        assert.deepStrictEqual(values(window), requiresFocus ? [] : ["B1"]);
    });
}

scenario("more than one item: one warning, cleared again, nothing submitted", async ctx => {
    const { window, poll } = await running(ctx);
    const warning = "More than one item is on the pad.";
    book(ctx.mock, "B1");
    book(ctx.mock, "B2");
    await poll();
    await poll();
    assert.deepStrictEqual(texts(window, "warning"), [warning]);
    book(ctx.mock, "B3");
    await poll();
    assert.deepStrictEqual(texts(window, "warning"), [warning]);
    assert.deepStrictEqual(values(window), []);
    ["B1", "B2", "B3"].forEach(ctx.mock.remove);
    await poll();
    assert.deepStrictEqual(texts(window, "warning"), []);
});

const patrons = (window, reply) => {
    window.kohaApi = () =>
        Promise.resolve({ ok: reply !== "error", status: reply === "error" ? 500 : 200, json: async () => reply });
};
const apiRequests = window => window.requests.filter(u => u.startsWith("/api/"));

scenario("a patron card opens that patron's checkout page", async ctx => {
    const { window, poll } = await running(ctx);
    patrons(window, [{ patron_id: 42 }]);
    card(ctx.mock, "A 1&2");
    await poll();
    await until(() => window.visited.length === 1, "navigation");
    const [url] = apiRequests(window);
    const query = new URL(url, "http://koha.test").searchParams;
    assert.strictEqual(query.get("cardnumber"), "A 1&2");
    assert.strictEqual(query.get("_match"), "exact");
    assert.ok(url.startsWith("/api/v1/patrons?"));
    assert.deepStrictEqual(window.visited, ["/cgi-bin/koha/circ/circulation.pl?borrowernumber=42"]);
    assert.deepStrictEqual(values(window), []);
});

for (const [name, reply] of [["no", []], ["two", [{ patron_id: 1 }, { patron_id: 2 }]], ["an error for", "error"]]) {
    scenario(`${name} patron for a card: warn, do not navigate`, async ctx => {
        const { window, poll } = await running(ctx);
        patrons(window, reply);
        card(ctx.mock, "C9");
        await poll();
        assert.deepStrictEqual(window.visited, []);
        assert.deepStrictEqual(texts(window, "warning"), ["No single patron has card number C9."]);
    });
}

scenario("a card is ignored unless a search or barcode box has focus", async ctx => {
    const { window, poll } = await running(ctx, { focused: "note" });
    card(ctx.mock, "C9");
    await poll();
    assert.deepStrictEqual(apiRequests(window), []);
});

scenario("reads faster for 10 s after a new item, also on the next page", async ctx => {
    const { window, client, poll } = await running(ctx);
    book(ctx.mock, "B1");
    await poll(1000);
    await poll(250); // activeFrequency 4
    const until10 = window.sessionStorage.getItem("padlockerActiveUntil");
    assert.strictEqual(Number(until10), 1000000 + 1000 + 10000);
    client.stop();

    const next = ctx.open(CIRCULATION, FORM, {}, { storage: { padlockerActiveUntil: until10 } });
    await next.client.start();
    const before = reads(next.window);
    ctx.t.mock.timers.tick(250);
    await until(() => reads(next.window) > before, "a fast read");
    await settle(20);
    for (let i = 0; i < 11; i++) {
        ctx.t.mock.timers.tick(1000);
        await settle(20);
    }
    const slow = reads(next.window);
    ctx.t.mock.timers.tick(250);
    await settle(40);
    assert.strictEqual(reads(next.window), slow, "back to idle");
    ctx.t.mock.timers.tick(750);
    await until(() => reads(next.window) === slow + 1, "an idle read");
});

scenario("reads never overlap", async ctx => {
    const { window, poll } = await running(ctx);
    ctx.mock.fail("/GetItems", "hang");
    await poll(1000);
    const count = reads(window);
    ctx.t.mock.timers.tick(3000);
    await settle(40);
    assert.strictEqual(reads(window), count);
});

scenario("a lost service is shown, retried and picked up again", async ctx => {
    const { window, poll } = await running(ctx);
    ctx.mock.fail("/GetItems", "error");
    await poll(1000);
    assert.strictEqual(state(window), "disconnected");
    ctx.mock.fail("/GetItems", null);
    ctx.t.mock.timers.tick(5000);
    await until(() => state(window) === "connected", "reconnection");
    await settle(20);
    book(ctx.mock, "B1");
    await poll(1000);
    assert.deepStrictEqual(values(window), ["B1"]);
});

scenario("nothing is read from the pad until the security changes are done", async ctx => {
    book(ctx.mock, "B1");
    ctx.mock.fail("/SetTagSecurity", "hang");
    ctx.t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
    const { window, client } = ctx.open(CIRCULATION, FORM, { events: [{ action: "unsecure", barcode: "B1" }] });
    const started = client.start();
    await until(() => ctx.mock.calls.some(c => c.path === "/SetTagSecurity"), "the change");
    assert.strictEqual(reads(window), 1, "only the read that found the item's tags");
    ctx.t.mock.timers.tick(5000);
    await started;
    assert.strictEqual(reads(window), 2);
});

scenario("switching the station off stops the reads", async ctx => {
    const { window } = await running(ctx, { path: RETURNS, options: undefined });
    window.localStorage.setItem("PadLockerActive", "false");
    ctx.t.mock.timers.tick(1000);
    await settle(30);
    const count = reads(window);
    ctx.t.mock.timers.tick(10000);
    await settle(30);
    assert.strictEqual(reads(window), count);
});
