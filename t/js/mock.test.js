const test = require("node:test");
const assert = require("node:assert");
const { startMock } = require("../mock/padlocker-service.js");

const post = (mock, path, body) =>
    fetch(mock.url + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });

async function withMock(fn) {
    const mock = await startMock();
    try {
        await fn(mock);
    } finally {
        await mock.close();
    }
}

test("answers the protocol requests", () =>
    withMock(async mock => {
        mock.place({ id: "B1", tags: ["T1", "T2"] });
        assert.deepStrictEqual(await (await fetch(mock.url + "/IsConnected")).json(), { IsConnectedResult: true });
        assert.strictEqual((await post(mock, "/connectReader")).status, 200);
        assert.deepStrictEqual(await (await fetch(mock.url + "/GetItems")).json(), {
            GetItemsResult: [{ Id: "B1", Type: "Book", Tags: [{ Id: "T1" }, { Id: "T2" }] }],
        });
    }));

test("SetTagSecurity records the state, and rejects an unknown tag", () =>
    withMock(async mock => {
        mock.place({ id: "B1", tags: ["T1"] });
        assert.strictEqual((await post(mock, "/SetTagSecurity", { tagId: "T1", isSecured: false })).status, 200);
        assert.strictEqual(mock.secured.get("T1"), false);
        assert.strictEqual((await post(mock, "/SetTagSecurity", { tagId: "nope", isSecured: false })).status, 404);
        assert.deepStrictEqual(mock.calls.map(c => c.path), ["/SetTagSecurity", "/SetTagSecurity"]);
    }));

test("allows cross-origin and local network requests", () =>
    withMock(async mock => {
        const res = await fetch(mock.url + "/GetItems");
        assert.strictEqual(res.headers.get("access-control-allow-origin"), "*");
        const pre = await fetch(mock.url + "/SetTagSecurity", { method: "OPTIONS" });
        assert.strictEqual(pre.status, 204);
        assert.match(pre.headers.get("access-control-allow-methods"), /POST/);
        assert.match(pre.headers.get("access-control-allow-headers"), /Content-Type/i);
        assert.strictEqual(pre.headers.get("access-control-allow-private-network"), "true");
    }));

test("fail modes: error, garbage, hang, and back to normal", () =>
    withMock(async mock => {
        mock.fail("/GetItems", "error");
        assert.strictEqual((await fetch(mock.url + "/GetItems")).status, 500);
        mock.fail("/GetItems", "garbage");
        await assert.rejects((await fetch(mock.url + "/GetItems")).json());
        mock.fail("/GetItems", "hang");
        await assert.rejects(fetch(mock.url + "/GetItems", { signal: AbortSignal.timeout(100) }), { name: "TimeoutError" });
        mock.fail("/GetItems", null);
        assert.strictEqual((await fetch(mock.url + "/GetItems")).status, 200);
    }));

test("control interface for manual use", () =>
    withMock(async mock => {
        await post(mock, "/_mock/place", { id: "B1", tags: ["T1"] });
        await post(mock, "/_mock/place", { id: "C9", type: "Person", tags: ["T9"] });
        await post(mock, "/_mock/remove", { id: "C9" });
        await post(mock, "/SetTagSecurity", { tagId: "T1", isSecured: false });
        const state = await (await fetch(mock.url + "/_mock/state")).json();
        assert.deepStrictEqual(state.items, [{ id: "B1", type: "Book", tags: ["T1"] }]);
        assert.deepStrictEqual(state.secured, { T1: false });
        await post(mock, "/_mock/fail", { path: "/GetItems", mode: "error" });
        assert.strictEqual((await fetch(mock.url + "/GetItems")).status, 500);
        await post(mock, "/_mock/clear");
        assert.deepStrictEqual((await (await fetch(mock.url + "/_mock/state")).json()).items, []);
    }));
