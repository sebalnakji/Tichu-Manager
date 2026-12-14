"""완료된 티츄비 경기를 매니저의 일반 경기로 변환한다."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from core.season import KST
from dto.tichube import ReplayMatch, ReplayPlayer
from models.models import Match, Player, TichubeImport, TichubePlayer, TichubeReplayArchive
from services.score_service import ScoreService


def account_key(account: str) -> str:
    return account.strip().casefold()


def resolve_players(players: list[ReplayPlayer], db: Session) -> tuple[dict[str, int], list[ReplayPlayer]]:
    keys = {key for player in players for key in (player.account_id, account_key(player.name))}
    mappings = dict(db.execute(
        select(TichubePlayer.account_key, TichubePlayer.player_id)
        .join(Player, Player.id == TichubePlayer.player_id)
        .where(TichubePlayer.account_key.in_(keys))
    ).all())
    resolved = {}
    missing = []
    for player in players:
        player_id = mappings.get(player.account_id) or mappings.get(account_key(player.name))
        if player_id is None:
            missing.append(player)
        else:
            resolved[player.account_id] = player_id
    return resolved, missing


def build_match(replay: ReplayMatch, player_ids: dict[str, int]) -> Match:
    if replay.started_at.utcoffset() is None:
        raise ValueError("리플레이 경기 시각에 시간대가 없습니다.")
    if len(player_ids) != 4 or len(set(player_ids.values())) != 4:
        raise ValueError("서로 다른 티츄비 계정 네 개를 매니저 선수 네 명에 연결해 주세요.")

    teams = {player.account_id: player.team for player in replay.players}
    team_a = [player_ids[account] for account, team in teams.items() if team == "A"]
    team_b = [player_ids[account] for account, team in teams.items() if team == "B"]
    if len(team_a) != 2 or len(team_b) != 2:
        raise ValueError("두 팀에 각각 두 선수가 있는 경기만 가져올 수 있습니다.")

    rounds = []
    total_a = total_b = 0
    for expected, row in enumerate(replay.rounds, 1):
        if row.number != expected:
            raise ValueError(f"{expected}라운드가 빠졌거나 순서가 다릅니다.")
        if ScoreService.is_finished(total_a, total_b):
            raise ValueError("종료 조건을 충족한 뒤에도 라운드가 남아 있습니다.")

        total_a += row.score_a
        total_b += row.score_b
        if row.first is None and row.second is None:
            if row.calls:
                raise ValueError(f"{expected}라운드는 확인된 팀 점수만 저장할 수 있습니다.")
            rounds.append({
                "round": expected,
                "team_a_base": row.score_a,
                "team_b_base": row.score_b,
                "events": [],
                "direct": True,
            })
            continue
        if row.first == row.second or row.first not in teams or row.second not in teams:
            raise ValueError(f"{expected}라운드의 1·2위 정보가 올바르지 않습니다.")

        events = []
        for call in row.calls:
            if call.account_id not in teams:
                raise ValueError(f"{expected}라운드에 참가자가 아닌 선수의 선언이 있습니다.")
            success = call.account_id == row.first
            events.append({"type": call.kind, "player_id": player_ids[call.account_id], "success": success})

        if teams[row.first] == teams[row.second]:
            events.append({"type": "one_two", "team": teams[row.first]})
            base_a = base_b = 0
        else:
            bonus = ScoreService.calculate_round_score(0, 0, events, team_a, team_b)
            base_a = row.score_a - bonus["team_a_bonus"]
            base_b = row.score_b - bonus["team_b_bonus"]

        try:
            ScoreService.validate_round(expected, base_a, base_b, events, team_a, team_b)
        except ValueError as error:
            raise ValueError(f"{expected}라운드: {error}") from error
        scored = ScoreService.calculate_round_score(base_a, base_b, events, team_a, team_b)
        if (scored["team_a_total"], scored["team_b_total"]) != (row.score_a, row.score_b):
            raise ValueError(f"{expected}라운드의 점수가 계산 결과와 다릅니다.")
        rounds.append({"round": expected, "team_a_base": base_a, "team_b_base": base_b, "events": events})

    if (total_a, total_b) != (replay.final_a, replay.final_b):
        raise ValueError("라운드 점수 합계와 리플레이 최종 점수가 다릅니다.")
    if not ScoreService.is_finished(total_a, total_b):
        raise ValueError("일반 티츄 팀전 종료 점수에 도달한 경기만 가져올 수 있습니다.")
    return Match(
        play_date=replay.started_at.astimezone(KST).date(),
        team_a_ids=team_a,
        team_b_ids=team_b,
        rounds=rounds,
        score_a=total_a,
        score_b=total_b,
        winner_team="A" if total_a > total_b else "B",
        status="FINISHED",
    )


def add_replay_archive(replay: ReplayMatch, match: Match, db: Session) -> None:
    last = replay.frames[-1]
    if any(left.at_ms > right.at_ms for left, right in zip(replay.frames, replay.frames[1:])):
        raise ValueError("리플레이 프레임의 시간 순서가 올바르지 않습니다.")
    if last.phase != "END" or (last.score_a, last.score_b) != (replay.final_a, replay.final_b):
        raise ValueError("리플레이 재생 기록의 최종 점수가 경기 결과와 다릅니다.")
    db.add(TichubeReplayArchive(match_id=match.id, data={
        "players": [{"name": player.name, "team": player.team} for player in replay.players],
        "frames": [frame.model_dump() for frame in replay.frames],
    }))


def save_match(replay: ReplayMatch, match: Match, db: Session) -> None:
    db.add(match)
    db.flush()
    db.add(TichubeImport(replay_id=replay.replay_id, match_id=match.id))
    db.flush()
    if replay.frames:
        add_replay_archive(replay, match, db)
    for row in match.rounds:
        ScoreService.save_round_stats(match.id, row["round"], row["events"], db)
    db.commit()
