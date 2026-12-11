"""티츄비 브라우저 확장이 반환하는 경기 데이터."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints


ReplayId = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,19}$")]
AccountId = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,19}$")]
Account = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Team = Literal["A", "B"]
Score = Annotated[int, Field(strict=True, ge=-1_000_000, le=1_000_000)]


class AccountMapping(BaseModel):
    account: Account | None


class ReplayPlayer(BaseModel):
    account_id: AccountId
    name: Account
    team: Team


class ReplayCall(BaseModel):
    account_id: AccountId
    kind: Literal["tichu", "grand"]


class ReplayRound(BaseModel):
    number: int = Field(ge=1, le=500)
    first: AccountId
    second: AccountId
    calls: list[ReplayCall] = Field(max_length=4)
    score_a: Score
    score_b: Score


class ReplayMatch(BaseModel):
    replay_id: ReplayId
    started_at: datetime
    players: list[ReplayPlayer] = Field(min_length=4, max_length=4)
    rounds: list[ReplayRound] = Field(min_length=1, max_length=500)
    final_a: Score
    final_b: Score
