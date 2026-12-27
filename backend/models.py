
from sqlalchemy import (
    Column,
    Integer,
    String,
    Boolean,
    ForeignKey,
    UniqueConstraint
)

from database import Base


# ==========================================
# USER DATABASE MODEL
# ==========================================

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)

    name = Column(String(100), nullable=False)

    email = Column(
        String(150),
        unique=True,
        index=True,
        nullable=False
    )

    password = Column(String(255), nullable=False)

    role = Column(String(20), default="fan")


# ==========================================
# MATCH DATABASE MODEL
# ==========================================

class Match(Base):
    __tablename__ = "matches"

    id = Column(Integer, primary_key=True, index=True)

    team1 = Column(String(100), nullable=False)

    team2 = Column(String(100), nullable=False)

    venue = Column(String(200), nullable=False)

    status = Column(String(30), default="upcoming")

    team1_runs = Column(Integer, default=0)

    team1_wickets = Column(Integer, default=0)

    team2_runs = Column(Integer, default=0)

    team2_wickets = Column(Integer, default=0)

    current_innings = Column(Integer, default=1)

    is_live = Column(Boolean, default=False)

    # STRIKE ROTATION
    striker = Column(String(100), nullable=True)

    non_striker = Column(String(100), nullable=True)


# ==========================================
# BALL DATABASE MODEL
# ==========================================

class Ball(Base):
    __tablename__ = "balls"

    id = Column(Integer, primary_key=True, index=True)

    match_id = Column(
        Integer,
        ForeignKey("matches.id"),
        nullable=False
    )

    innings = Column(Integer, nullable=False)

    seq = Column(Integer, nullable=False)

    over_number = Column(Integer, nullable=False)

    ball_number = Column(Integer, nullable=False)

    batsman = Column(String(100), nullable=True)

    bowler = Column(String(100), nullable=True)

    runs = Column(Integer, default=0)

    extras = Column(Integer, default=0)

    wickets = Column(Integer, default=0)

    ball_type = Column(String(30), default="legal")

    commentary = Column(String(500), nullable=True)


# ==========================================
# MATCH WINNER PREDICTION MODEL
# ==========================================

class Prediction(Base):
    __tablename__ = "predictions"

    id = Column(Integer, primary_key=True, index=True)

    user_id = Column(
        Integer,
        ForeignKey("users.id"),
        nullable=False
    )

    match_id = Column(
        Integer,
        ForeignKey("matches.id"),
        nullable=False
    )

    predicted_winner = Column(
        String(100),
        nullable=False
    )

    # ONE USER CAN PREDICT ONLY ONCE PER MATCH
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "match_id",
            name="unique_user_match_prediction"
        ),
    )
