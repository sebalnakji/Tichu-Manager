const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const extension = path.join(__dirname, "..", "browser-extension");
const replay = {
    id: 33221,
    completed: true,
    startedAt: 1796831880000,
    data: {
        initial: {
            type: "TICHU",
            round: 1,
            phase: "LATI",
            players: [101, 102, 103, 104].map((id, index) => ({
                id, name: "account-" + id, team: index < 2 ? 0 : 1,
                sti: false, lati: null, roundExit: false, roundRank: null
            })),
            teamScores: {roundScores: [], a: 0, b: 0}
        },
        frames: [{
            d: [
                {op: "replace", path: "/players/0/sti", value: true},
                {op: "replace", path: "/players/2/lati", value: true},
                {op: "replace", path: "/players/0/roundExit", value: true},
                {op: "replace", path: "/players/0/roundRank", value: 0},
                {op: "replace", path: "/players/1/roundExit", value: true},
                {op: "replace", path: "/players/1/roundRank", value: 1}
            ]
        }, {
            d: [
                {op: "add", path: "/teamScores/roundScores/0", value: {round: 1, a: 300, b: -200}},
                {op: "replace", path: "/teamScores/a", value: 300},
                {op: "replace", path: "/teamScores/b", value: -200},
                {op: "replace", path: "/phase", value: "END"}
            ]
        }]
    }
};

function load(context, script) {
    vm.runInContext(fs.readFileSync(path.join(extension, script), "utf8"), context);
}

test("converts a replay without including cards or other site data", () => {
    const context = vm.createContext({structuredClone});
    load(context, "replay.js");
    const result = JSON.parse(JSON.stringify(context.convertReplay(replay, "33221")));
    assert.deepEqual(result.rounds, [{
        number: 1, first: "101", second: "102",
        calls: [{account_id: "101", kind: "tichu"}, {account_id: "103", kind: "grand"}],
        score_a: 300, score_b: -200
    }]);
    assert.equal(result.final_a, 300);
    assert.equal(result.players.length, 4);
    assert.equal(result.players[2].team, "B");
    assert.throws(() => context.convertReplay({...replay, completed: false}, "33221"), /완료/);
    assert.throws(() => context.convertReplay(replay, "44444"), /요청한 리플레이/);
});

test("only captures the matching replay response from the browser's normal requests", () => {
    const window = new EventTarget();
    class FakeRequest extends EventTarget {
        open() {}
    }
    const location = new URL("https://tichu.be/replay/game/tichu/33221");
    let messageHandler;
    const chrome = {runtime: {id: "extension", onMessage: {addListener: listener => {messageHandler = listener;}}}};
    const captureContext = vm.createContext({window, XMLHttpRequest: FakeRequest, location, URL, Event, CustomEvent});
    const replayContext = vm.createContext({window, location, chrome, Event, structuredClone});
    load(captureContext, "capture.js");
    load(replayContext, "replay.js");

    function deliver(url, payload) {
        const request = new FakeRequest();
        request.open("GET", url);
        request.response = JSON.stringify(payload);
        request.status = 200;
        request.dispatchEvent(new Event("load"));
    }

    let reply;
    const read = () => messageHandler({type: "read-replay"}, {id: "extension"}, value => {reply = value;});
    deliver("https://other.example/api/replay/33221", replay);
    deliver("/api/replay/33222", replay);
    read();
    assert.equal(reply, null);
    deliver("/api/replay/33221", replay);
    read();
    assert.equal(reply.replay.replay_id, "33221");
});
