from datetime import date

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from core.database import get_db
from core.properties import settings
from dto.tichube import ReplayMatch
from models.models import Match, MatchStats, TichubeImport
from routers.tichube import router
from services import match_trash_service, tichube_service


def replay_request():
    replay = [
        ((3, 4), [(3, "tichu")], (0, 300)),
        ((1, 3), [(4, "tichu")], (20, -20)),
        ((1, 2), [], (200, 0)),
        ((1, 4), [(4, "grand")], (50, -150)),
        ((3, 2), [(3, "tichu")], (45, 155)),
        ((3, 4), [(3, "grand")], (0, 400)),
        ((2, 3), [(4, "tichu")], (45, -45)),
        ((3, 1), [(2, "tichu")], (-40, 40)),
        ((4, 1), [(1, "tichu")], (-70, 70)),
        ((1, 4), [(1, "tichu")], (125, 75)),
        ((4, 1), [(1, "grand"), (4, "tichu")], (-195, 195)),
    ]
    return {
        "replay_id": "561234",
        "started_at": "2026-12-09T15:58:00Z",
        "players": [
            {"account_id": str(100 + n), "name": f"account-{n}", "team": "A" if n <= 2 else "B"}
            for n in range(1, 5)
        ],
        "rounds": [
            {
                "number": number,
                "first": str(100 + finishes[0]),
                "second": str(100 + finishes[1]),
                "calls": [{"account_id": str(100 + player), "kind": kind} for player, kind in calls],
                "score_a": points[0],
                "score_b": points[1],
            }
            for number, (finishes, calls, points) in enumerate(replay, 1)
        ],
        "final_a": 180,
        "final_b": 1020,
    }


def get_client(db):
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_db] = lambda: db
    return TestClient(app)


def connect_players(client, player_ids):
    for number, player_id in enumerate(player_ids, 1):
        # Exercise both stable account IDs and case-insensitive account names.
        account = str(100 + number) if number <= 2 else f"Account-{number}"
        response = client.put(f"/api/admin/tichube/players/{player_id}", json={"account": account})
        assert response.status_code == 200


def test_import_complete_replay_and_skip_duplicate(db, player_ids):
    replay = replay_request()
    endpoint = "/api/admin/tichube/replays"
    with get_client(db) as client:
        assert client.post(endpoint, json=replay).status_code == 401
        client.headers["Authorization"] = settings.ADMIN_CODE
        assert client.post(endpoint, json=replay).json()["detail"]["players"] == replay["players"]
        connect_players(client, player_ids)

        response = client.post(endpoint, json=replay)
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["saved"] is True
        duplicate = {"saved": False, "match_id": result["match_id"]}
        assert client.post(endpoint, json=replay).json() == duplicate
        assert client.get(endpoint + "/561234").json() == duplicate

    assert db.query(Match).count() == db.query(TichubeImport).count() == 1
    match = db.get(Match, result["match_id"])
    assert (match.status, match.winner_team, match.score_a, match.score_b) == ("FINISHED", "B", 180, 1020)
    assert match.play_date == date(2026, 12, 10)
    assert match.team_a_ids == player_ids[:2]
    assert match.team_b_ids == player_ids[2:]
    assert [row["round"] for row in match.rounds if any(e["type"] == "one_two" for e in row["events"])] == [1, 3, 6]
    stats = db.query(MatchStats).all()
    assert sum(row.is_tichu_try for row in stats) == 8
    assert sum(row.is_tichu_succ for row in stats) == 4
    assert sum(row.is_grand_try for row in stats) == 3
    assert sum(row.is_grand_succ for row in stats) == 1


def test_reject_invalid_scores_and_conflicting_account_mappings(db, player_ids):
    replay = replay_request()
    with get_client(db) as client:
        client.headers["Authorization"] = settings.ADMIN_CODE
        connect_players(client, player_ids)
        assert client.put(
            f"/api/admin/tichube/players/{player_ids[0]}", json={"account": "ACCOUNT-3"}
        ).status_code == 409
        replay["rounds"][0]["score_b"] += 100
        assert client.post("/api/admin/tichube/replays", json=replay).status_code == 422

    assert db.query(Match).count() == db.query(MatchStats).count() == db.query(TichubeImport).count() == 0


def test_duplicate_constraint_rolls_back_losing_write_and_survives_match_removal(db, player_ids):
    replay = ReplayMatch.model_validate(replay_request())
    player_map = {player.account_id: player_id for player, player_id in zip(replay.players, player_ids)}
    first = tichube_service.build_match(replay, player_map)
    tichube_service.save_match(replay.replay_id, first, db)
    with pytest.raises(IntegrityError):
        tichube_service.save_match(replay.replay_id, tichube_service.build_match(replay, player_map), db)
    db.rollback()
    assert db.query(Match).count() == 1

    db.query(Match).delete(synchronize_session=False)
    match_trash_service.delete_trash_rows_without_match(db)
    db.commit()
    assert db.get(TichubeImport, replay.replay_id).match_id is None
    with get_client(db) as client:
        client.headers["Authorization"] = settings.ADMIN_CODE
        assert client.get(f"/api/admin/tichube/replays/{replay.replay_id}").json() == {
            "saved": False, "match_id": None
        }
