"""티츄비 브라우저 확장이 반환하는 경기 데이터."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints


ReplayId = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,19}$")]
AccountId = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,19}$")]
Account = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Team = Literal["A", "B"]
Score = Annotated[int, Field(strict=True, ge=-1_000_000, le=1_000_000)]
Seat = Annotated[int, Field(strict=True, ge=0, le=3)]
CallKind = Literal["tichu", "grand"]
CardLabel = Annotated[str, StringConstraints(min_length=1, max_length=16)]


class AccountMapping(BaseModel):
    account: Account | None


class ReplayPlayer(BaseModel):
    account_id: AccountId
    name: Account
    team: Team


class ReplayCall(BaseModel):
    account_id: AccountId
    kind: CallKind


class ReplayRound(BaseModel):
    number: int = Field(ge=1, le=500)
    first: AccountId | None = None
    second: AccountId | None = None
    calls: list[ReplayCall] = Field(max_length=4)
    score_a: Score
    score_b: Score


class ReplaySeatState(BaseModel):
    hand: list[CardLabel] | None = Field(default=None, max_length=14)
    rank: int | None = Field(default=None, ge=1, le=4)
    call: CallKind | None = None
    passed: bool = False


class ReplayPlay(BaseModel):
    by: Seat
    cards: list[CardLabel] = Field(min_length=1, max_length=14)


class ReplayExchange(BaseModel):
    sender: Seat
    receiver: Seat
    card: CardLabel | None = None


class ReplayCapture(BaseModel):
    by: Seat
    cards: list[CardLabel] = Field(min_length=1, max_length=56)


class ReplayFrame(BaseModel):
    at_ms: int = Field(ge=0, le=86_400_000)
    round: int = Field(ge=1, le=501)
    phase: Annotated[str, StringConstraints(pattern=r"^[A-Z_]{1,24}$")]
    score_a: Score | None = None
    score_b: Score | None = None
    turn: Seat | None = None
    wish: int | None = Field(default=None, ge=2, le=14)
    dragon: Seat | None = None
    seats: list[ReplaySeatState] = Field(min_length=4, max_length=4)
    plays: list[ReplayPlay] = Field(default_factory=list, max_length=56)
    exchanges: list[ReplayExchange] = Field(default_factory=list, max_length=12)
    captures: list[ReplayCapture] = Field(default_factory=list, max_length=4)


class ReplayMatch(BaseModel):
    replay_id: ReplayId
    started_at: datetime
    players: list[ReplayPlayer] = Field(min_length=4, max_length=4)
    rounds: list[ReplayRound] = Field(min_length=1, max_length=500)
    final_a: Score
    final_b: Score
    frames: list[ReplayFrame] = Field(default_factory=list, max_length=12_000)
