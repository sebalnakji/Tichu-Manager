"""관리자용 티츄비 계정 매칭 및 완료 경기 가져오기."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.database import get_db
from dto.tichube import AccountMapping, ReplayId, ReplayMatch
from models.models import Match, Player, TichubeImport, TichubePlayer
from routers.admin import verify_admin
from services import tichube_service


router = APIRouter(
    prefix="/api/admin/tichube", tags=["Tichu.be"], dependencies=[Depends(verify_admin)]
)


@router.get("/players")
def list_accounts(db: Session = Depends(get_db)):
    rows = db.execute(
        select(Player.id, Player.name, TichubePlayer.account)
        .outerjoin(TichubePlayer, TichubePlayer.player_id == Player.id)
        .order_by(Player.name)
    )
    return [{"id": player_id, "name": name, "account": account} for player_id, name, account in rows]


@router.put("/players/{player_id}")
def set_account(player_id: int, mapping: AccountMapping, db: Session = Depends(get_db)):
    if db.get(Player, player_id) is None:
        raise HTTPException(404, "매니저 선수를 찾을 수 없습니다.")
    existing = db.get(TichubePlayer, player_id)
    if mapping.account is None:
        if existing:
            db.delete(existing)
    else:
        key = tichube_service.account_key(mapping.account)
        db.execute(delete(TichubePlayer).where(
            TichubePlayer.account_key == key,
            TichubePlayer.player_id.notin_(select(Player.id)),
        ))
        if existing:
            existing.account = mapping.account
            existing.account_key = key
        else:
            db.add(TichubePlayer(player_id=player_id, account=mapping.account, account_key=key))
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(409, "이 티츄비 계정은 이미 다른 선수에 연결되어 있습니다.") from error
    return {"account": mapping.account}


def existing_import(replay_id: str, db: Session) -> dict | None:
    record = db.get(TichubeImport, replay_id)
    if record is None:
        return None
    match = db.get(Match, record.match_id) if record.match_id is not None else None
    return {
        "saved": False,
        "match_id": match.id if match and match.status == "FINISHED" else None,
    }


@router.get("/replays/{replay_id}")
def replay_status(replay_id: ReplayId, db: Session = Depends(get_db)):
    return existing_import(replay_id, db)


@router.post("/replays")
def import_replay(replay: ReplayMatch, db: Session = Depends(get_db)):
    duplicate = existing_import(replay.replay_id, db)
    if duplicate:
        return duplicate

    if len({player.account_id for player in replay.players}) != 4:
        raise HTTPException(422, "리플레이 참가자 계정 네 개가 서로 달라야 합니다.")
    player_ids, missing = tichube_service.resolve_players(replay.players, db)
    if missing:
        raise HTTPException(422, {
            "message": "참가자를 매니저 선수에 연결한 뒤 다시 가져와 주세요.",
            "players": [player.model_dump() for player in missing],
        })
    try:
        match = tichube_service.build_match(replay, player_ids)
        tichube_service.save_match(replay.replay_id, match, db)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except IntegrityError:
        db.rollback()
        duplicate = existing_import(replay.replay_id, db)
        if duplicate:
            return duplicate
        raise
    return {"saved": True, "match_id": match.id}
