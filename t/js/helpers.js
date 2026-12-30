const test = require("node:test");
const { JSDOM } = require("jsdom");
const { startMock } = require("../mock/padlocker-service.js");
const PadLocker = require("../../Koha/Plugin/Com/OpenFifth/PadLocker/js/padlocker.js");

const I18N = "../../Koha/Plugin/Com/OpenFifth/PadLocker/i18n/";
const strings = lang => require(`${I18N}${lang}.json`);

const CIRCULATION = "/cgi-bin/koha/circ/circulation.pl";
const RETURNS = "/cgi-bin/koha/circ/returns.pl";

// A staff page with the client loaded but not started.
function page(path, bodyHtml, dataOverrides, mock, { storage = {}, station = true } = {}) {
    const { window } = new JSDOM(`<!DOCTYPE html><body><main>${bodyHtml}</main></body>`, {
        url: "http://koha.test" + path,
        pretendToBeVisual: true,
    });
    window.requests = [];
    window.fetch = (url, options) => {
        window.requests.push(String(url));
        const target = String(url).startsWith("/api/") ? (window.kohaApi ?? mock.url + "/nowhere") : url;
        return typeof target === "function" ? target(String(url)) : fetch(target, options);
    };
    window.AbortController = AbortController;
    // Delegate to Node's timers, so that node:test's mock timers apply.
    window.setTimeout = (...args) => setTimeout(...args);
    window.clearTimeout = id => clearTimeout(id);
    window.Date = { now: () => Date.now() };
    window.document.hasFocus = () => true;
    window.alert = () => assert.fail("alert() used");

    if (station) window.localStorage.setItem("PadLockerActive", "true");
    for (const [key, value] of Object.entries(storage)) window.sessionStorage.setItem(key, value);

    window.submitted = [];
    window.document.addEventListener("submit", event => {
        event.preventDefault();
        window.submitted.push(Object.fromEntries(new window.FormData(event.target)));
    });
    window.visited = [];

    const data = {
        url: mock.url,
        idleFrequency: 1,
        activeFrequency: 4,
        requiresFocus: false,
        refusedSecure: false,
        blockWithdrawn: false,
        scannedBarcode: null,
        events: [],
        strings: strings("en"),
        ...dataOverrides,
    };
    const client = PadLocker.create({ window, data, navigate: url => window.visited.push(url) });
    return { window, client };
}

// A test with its own mock service; every client it opens is stopped afterwards.
function scenario(name, fn) {
    test(name, async t => {
        const mock = await startMock();
        const clients = [];
        const open = (...args) => {
            const opened = page(args[0], args[1] ?? "", args[2] ?? {}, mock, args[3]);
            clients.push(opened.client);
            return opened;
        };
        try {
            await fn({ t, mock, open });
        } finally {
            clients.forEach(client => client.stop());
            await mock.close();
        }
    });
}

const assert = require("node:assert");
const texts = (window, type) => [...window.document.querySelectorAll(`.padlocker-${type}`)].map(el => el.textContent);
const state = window => window.document.getElementById("padlocker-status")?.dataset.state;

// Real time, for waiting on the mock's HTTP replies while timers are mocked.
const realSetImmediate = setImmediate;
const realSetTimeout = setTimeout;
async function until(condition, what = "condition") {
    for (let i = 0; i < 2000; i++) {
        if (condition()) return;
        await new Promise(resolve => realSetImmediate(resolve));
    }
    assert.fail(`timed out waiting for ${what}`);
}
const settle = (ms = 50) => new Promise(resolve => realSetTimeout(resolve, ms));

module.exports = { scenario, strings, texts, state, until, settle, CIRCULATION, RETURNS };
