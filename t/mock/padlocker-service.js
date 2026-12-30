#!/usr/bin/env node
// A stand-in for the PadLocker web service, for tests and manual use.
// The protocol is inferred from earlier client code, not from vendor
// documentation: check it against a real PadLocker.
//
//   node t/mock/padlocker-service.js --port 21645
//   curl -d '{"id":"BARCODE","tags":["T1"]}' http://localhost:21645/_mock/place
//   curl http://localhost:21645/_mock/state
const http = require("node:http");

const CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Private-Network": "true",
};

function startMock({ port = 0 } = {}) {
    let items = [];
    const secured = new Map(); // tag id -> boolean
    const calls = []; // POSTs to the service
    const failures = new Map(); // path -> 'error' | 'hang' | 'garbage'

    const control = {
        place: ({ id, type = "Book", tags = [] }) => {
            items = items.filter(item => item.id !== id).concat({ id, type, tags });
        },
        remove: id => {
            items = items.filter(item => item.id !== id);
        },
        clear: () => {
            items = [];
            secured.clear();
            failures.clear();
            calls.length = 0;
        },
        fail: (path, mode) => (mode ? failures.set(path, mode) : failures.delete(path)),
    };

    const send = (res, status, body, raw = false) => {
        res.writeHead(status, { ...CORS, "Content-Type": "application/json", Connection: "close" });
        res.end(body === undefined ? "" : raw ? body : JSON.stringify(body));
    };

    function handle(req, res, body) {
        const path = new URL(req.url, "http://localhost").pathname;
        if (req.method === "OPTIONS") return send(res, 204);

        if (path === "/_mock/state") return send(res, 200, { items, secured: Object.fromEntries(secured), calls });
        if (path === "/_mock/place") return send(res, 200, control.place(body) ?? {});
        if (path === "/_mock/remove") return send(res, 200, control.remove(body.id) ?? {});
        if (path === "/_mock/clear") return send(res, 200, control.clear() ?? {});
        if (path === "/_mock/fail") {
            control.fail(body.path, body.mode);
            return send(res, 200, {});
        }

        if (req.method === "POST") calls.push({ path, body });
        const failure = failures.get(path);
        if (failure === "hang") return;
        if (failure === "error") return send(res, 500, {});
        if (failure === "garbage") return send(res, 200, "<not json", true);

        if (path === "/IsConnected") return send(res, 200, { IsConnectedResult: true });
        if (path === "/connectReader") return send(res, 200, {});
        if (path === "/GetItems") {
            return send(res, 200, {
                GetItemsResult: items.map(({ id, type, tags }) => ({ Id: id, Type: type, Tags: tags.map(tag => ({ Id: tag })) })),
            });
        }
        if (path === "/SetTagSecurity") {
            if (!items.some(item => item.tags.includes(body.tagId))) return send(res, 404, {});
            secured.set(body.tagId, body.isSecured);
            return send(res, 200, {});
        }
        return send(res, 404, {});
    }

    const server = http.createServer((req, res) => {
        let raw = "";
        req.on("data", chunk => (raw += chunk));
        req.on("end", () => {
            let body = {};
            try {
                body = raw ? JSON.parse(raw) : {};
            } catch {
                return send(res, 400, {});
            }
            handle(req, res, body);
        });
    });

    return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () =>
            resolve({
                ...control,
                url: `http://127.0.0.1:${server.address().port}`,
                secured,
                calls,
                close: () =>
                    new Promise(done => {
                        server.close(done);
                        server.closeAllConnections();
                    }),
            })
        );
    });
}

module.exports = { startMock };

if (require.main === module) {
    const at = process.argv.indexOf("--port");
    startMock({ port: at > -1 ? Number(process.argv[at + 1]) : 21645 }).then(mock =>
        console.log(`Mock PadLocker service on ${mock.url}`)
    );
}
