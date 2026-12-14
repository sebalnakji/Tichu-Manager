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
            id: 1234,
            round: 1,
            phase: "LATI",
            players: [101, 102, 103, 104].map((id, index) => ({
                id, index, name: "account-" + id, team: index < 2 ? 0 : 1,
                cards: [{id: 10 + index, type: ["A", "B", "C", "D"][index], number: 14}],
                sti: false, lati: null, roundExit: false, roundRank: null
            })),
            teamScores: {roundScores: [], a: 0, b: 0},
            complexes: []
        },
        frames: [{
            t: 1000,
            d: [
                {op: "add", path: "/complexes/0", value: {playerIndex: 0, cards: [{id: 10, type: "A", number: 14}]}},
                {op: "remove", path: "/players/0/cards/0"},
                {op: "replace", path: "/players/0/sti", value: true},
                {op: "replace", path: "/players/2/lati", value: true},
                {op: "replace", path: "/players/0/roundExit", value: true},
                {op: "replace", path: "/players/0/roundRank", value: 0},
                {op: "replace", path: "/players/1/roundExit", value: true},
                {op: "replace", path: "/players/1/roundRank", value: 1}
            ]
        }, {
            t: 2000,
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

test("converts all hands and played cards along with round details", () => {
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
    assert.equal(result.source_room, "1234");
    assert.deepEqual(result.frames[0].seats.map(seat => seat.hand), [["별 A"], ["하트 A"], ["번개 A"], ["구름 A"]]);
    assert.deepEqual(result.frames[1].seats[0].hand, []);
    assert.deepEqual(result.frames[1].plays, [{by: 0, cards: ["별 A"]}]);
    assert.throws(() => context.convertReplay({...replay, completed: false}, "33221"), /완료/);
    assert.throws(() => context.convertReplay(replay, "44444"), /요청한 리플레이/);
});

test("preserves earlier score rows when recording begins in round four", () => {
    const context = vm.createContext({structuredClone});
    load(context, "replay.js");
    const partial = structuredClone(replay);
    partial.data.initial.round = 4;
    partial.data.initial.phase = "PLAY";
    partial.data.initial.teamScores = {
        a: 90, b: 610, roundScores: [
            {round: 1, a: 10, b: 90}, {round: 2, a: 80, b: 120}, {round: 3, a: 0, b: 400}
        ]
    };
    partial.data.frames[1].d[0] = {
        op: "add", path: "/teamScores/roundScores/3", value: {round: 4, a: 300, b: -200}
    };
    partial.data.frames[1].d[1].value = 390;
    partial.data.frames[1].d[2].value = 410;
    const result = JSON.parse(JSON.stringify(context.convertReplay(partial, "33221")));
    assert.deepEqual(result.rounds.slice(0, 3), [
        {number: 1, first: null, second: null, calls: [], score_a: 10, score_b: 90},
        {number: 2, first: null, second: null, calls: [], score_a: 80, score_b: 120},
        {number: 3, first: null, second: null, calls: [], score_a: 0, score_b: 400}
    ]);
    assert.equal(result.rounds[3].first, "101");
    assert.equal(result.frames[0].round, 4);
});

test("limits bulk and automatic candidates to available completed team matches", () => {
    const context = vm.createContext({URL, Date, setTimeout});
    load(context, "replay-list.js");
    load(context, "worker.js");
    const ended = 1796831880000;
    const entries = context.replayListEntries([
        {id: 70, type: "TICHU", completed: true, endedAt: ended - 1000},
        {id: 71, type: "TICHU", completed: true, endedAt: ended - 20_000},
        {id: 72, type: "TICHU_SINGLE", completed: true, endedAt: ended},
        {id: 73, type: "TICHU", completed: false, endedAt: ended},
    ]);
    assert.equal(JSON.stringify(entries.map(item => item.id)), '["70","71"]');
    assert.equal(JSON.stringify(context.recentCandidates(entries, ended).map(item => item.id)), '["70"]');
    const finished = {source_room: "1234", final_a: 570, final_b: 1230};
    assert.equal(context.sameFinishedGame(finished, "1234", [570, 1230]), true);
    assert.equal(context.sameFinishedGame(finished, "5678", [570, 1230]), false);
    assert.equal(context.sameFinishedGame(finished, "1234", [720, 1180]), false);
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
