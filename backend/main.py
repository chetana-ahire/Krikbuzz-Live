
from fastapi import (
    FastAPI, Depends, HTTPException,
    WebSocket, WebSocketDisconnect, Query
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from database import engine, Base, get_db, SessionLocal
from models import User, Match, Ball, Prediction
from pydantic import BaseModel, EmailStr
from passlib.context import CryptContext
from datetime import datetime, timedelta, timezone
from jose import jwt, JWTError
from typing import Optional


# ==========================================
# DATABASE AND MIGRATION
# ==========================================

Base.metadata.create_all(bind=engine)


def migrate_match_columns():
    with engine.begin() as connection:
        columns = connection.execute(
            text("PRAGMA table_info(matches)")
        ).fetchall()

        column_names = {column[1] for column in columns}

        if "striker" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE matches "
                    "ADD COLUMN striker VARCHAR(100)"
                )
            )

        if "non_striker" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE matches "
                    "ADD COLUMN non_striker VARCHAR(100)"
                )
            )


migrate_match_columns()


# ==========================================
# FASTAPI APP
# ==========================================

app = FastAPI(
    title="Krikbuzz Live API",
    description="Real-Time Cricket Match Centre",
    version="8.1.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)


# ==========================================
# WEBSOCKET MANAGER
# ==========================================

class ConnectionManager:

    def __init__(self):
        self.active_connections = {}

    async def connect(self, match_id, websocket):
        await websocket.accept()
        self.active_connections.setdefault(
            match_id, []
        ).append(websocket)

    def disconnect(self, match_id, websocket):
        connections = self.active_connections.get(
            match_id, []
        )

        if websocket in connections:
            connections.remove(websocket)

        if not connections:
            self.active_connections.pop(match_id, None)

    async def broadcast(self, match_id, message):
        connections = self.active_connections.get(
            match_id, []
        ).copy()

        for connection in connections:
            try:
                await connection.send_json(message)
            except Exception:
                self.disconnect(match_id, connection)


manager = ConnectionManager()


# ==========================================
# PASSWORD AND JWT
# ==========================================

pwd_context = CryptContext(
    schemes=["bcrypt"],
    deprecated="auto"
)

SECRET_KEY = "CHANGE_THIS_TO_A_NEW_RANDOM_SECRET_BEFORE_DEPLOYMENT"
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60

security = HTTPBearer()


def create_access_token(data):
    payload = data.copy()

    payload["exp"] = datetime.now(
        timezone.utc
    ) + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)

    return jwt.encode(
        payload,
        SECRET_KEY,
        algorithm=ALGORITHM
    )


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db)
):
    try:
        payload = jwt.decode(
            credentials.credentials,
            SECRET_KEY,
            algorithms=[ALGORITHM]
        )

        email = payload.get("sub")

        if not email:
            raise HTTPException(
                status_code=401,
                detail="Invalid token"
            )

    except JWTError:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired token"
        )

    user = db.query(User).filter(
        User.email == email
    ).first()

    if not user:
        raise HTTPException(
            status_code=401,
            detail="User not found"
        )

    return user


def get_current_admin(
    current_user: User = Depends(get_current_user)
):
    if current_user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="Only admin can perform this action"
        )

    return current_user


# ==========================================
# REQUEST MODELS
# ==========================================

class SignupRequest(BaseModel):
    name: str
    email: EmailStr
    password: str


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class MatchCreate(BaseModel):
    team1: str
    team2: str
    venue: str


class MatchUpdate(BaseModel):
    team1: Optional[str] = None
    team2: Optional[str] = None
    venue: Optional[str] = None


class BallCreate(BaseModel):
    innings: int
    batsman: str
    bowler: str

    non_striker: Optional[str] = None
    new_batsman: Optional[str] = None

    runs: int = 0
    extras: int = 0
    wickets: int = 0

    is_wicket: bool = False
    is_wide: bool = False
    is_no_ball: bool = False

    ball_type: str = "legal"
    commentary: str = ""


# NEW: PREDICTION REQUEST MODEL

class PredictionCreate(BaseModel):
    predicted_winner: str


# ==========================================
# CRICKET HELPERS
# ==========================================

ILLEGAL_BALLS = ["wide", "no_ball"]

EXTRAS_NOT_CHARGED_TO_BOWLER = [
    "bye",
    "leg_bye"
]


def get_balls(db, match_id, innings):
    return db.query(Ball).filter(
        Ball.match_id == match_id,
        Ball.innings == innings
    ).order_by(Ball.seq.asc()).all()


def calculate_innings_stats(
    db, match_id, innings, total_runs
):
    legal_balls = db.query(Ball).filter(
        Ball.match_id == match_id,
        Ball.innings == innings,
        Ball.ball_type.notin_(ILLEGAL_BALLS)
    ).count()

    overs = f"{legal_balls // 6}.{legal_balls % 6}"

    run_rate = (
        round(total_runs / (legal_balls / 6), 2)
        if legal_balls > 0 else 0.00
    )

    return {
        "overs": overs,
        "legal_balls": legal_balls,
        "run_rate": run_rate
    }


def rotate_strike(match):
    match.striker, match.non_striker = (
        match.non_striker,
        match.striker
    )


def calculate_batting_stats(balls):
    batting = {}

    for ball in balls:
        name = ball.batsman or "Unknown"

        if name not in batting:
            batting[name] = {
                "batsman": name,
                "runs": 0,
                "balls": 0,
                "fours": 0,
                "sixes": 0,
                "dismissals": 0
            }

        stats = batting[name]

        if ball.ball_type != "wide":
            stats["balls"] += 1

        batter_runs = ball.runs or 0
        stats["runs"] += batter_runs

        if batter_runs == 4:
            stats["fours"] += 1

        if batter_runs == 6:
            stats["sixes"] += 1

        stats["dismissals"] += ball.wickets or 0

    result = []

    for stats in batting.values():
        balls_faced = stats["balls"]

        stats["strike_rate"] = (
            round(stats["runs"] * 100 / balls_faced, 2)
            if balls_faced else 0.00
        )

        result.append(stats)

    return result


def calculate_bowling_stats(balls):
    bowling = {}

    for ball in balls:
        name = ball.bowler or "Unknown"

        if name not in bowling:
            bowling[name] = {
                "bowler": name,
                "legal_balls": 0,
                "runs_conceded": 0,
                "wickets": 0
            }

        stats = bowling[name]

        if ball.ball_type not in ILLEGAL_BALLS:
            stats["legal_balls"] += 1

        if ball.ball_type in EXTRAS_NOT_CHARGED_TO_BOWLER:
            conceded = ball.runs or 0
        else:
            conceded = (
                (ball.runs or 0) +
                (ball.extras or 0)
            )

        stats["runs_conceded"] += conceded
        stats["wickets"] += ball.wickets or 0

    result = []

    for stats in bowling.values():
        legal_balls = stats["legal_balls"]

        stats["overs"] = (
            f"{legal_balls // 6}.{legal_balls % 6}"
        )

        stats["economy"] = (
            round(
                stats["runs_conceded"] / (legal_balls / 6),
                2
            )
            if legal_balls else 0.00
        )

        result.append(stats)

    return result


def calculate_partnership(balls):
    partnership_runs = 0
    partnership_balls = 0

    for ball in balls:
        partnership_runs += (
            (ball.runs or 0) +
            (ball.extras or 0)
        )

        if ball.ball_type not in ILLEGAL_BALLS:
            partnership_balls += 1

        if (ball.wickets or 0) > 0:
            partnership_runs = 0
            partnership_balls = 0

    return {
        "runs": partnership_runs,
        "balls": partnership_balls
    }


# ==========================================
# MATCH RESULT
# ==========================================

def calculate_match_result(match):
    if match.status != "completed":
        return None

    team1_runs = match.team1_runs or 0
    team2_runs = match.team2_runs or 0
    team2_wickets = match.team2_wickets or 0

    if team1_runs > team2_runs:
        difference = team1_runs - team2_runs

        return {
            "winner": match.team1,
            "result": f"{match.team1} won by {difference} runs",
            "result_type": "win_by_runs",
            "margin": difference
        }

    if team2_runs > team1_runs:
        wickets_remaining = max(10 - team2_wickets, 0)

        return {
            "winner": match.team2,
            "result": (
                f"{match.team2} won by "
                f"{wickets_remaining} wickets"
            ),
            "result_type": "win_by_wickets",
            "margin": wickets_remaining
        }

    return {
        "winner": None,
        "result": "Match tied",
        "result_type": "tie",
        "margin": 0
    }


# ==========================================
# NEW: PREDICTION HELPERS
# ==========================================

def get_prediction_stats(db, match):
    team1_votes = db.query(Prediction).filter(
        Prediction.match_id == match.id,
        Prediction.predicted_winner == match.team1
    ).count()

    team2_votes = db.query(Prediction).filter(
        Prediction.match_id == match.id,
        Prediction.predicted_winner == match.team2
    ).count()

    total_votes = team1_votes + team2_votes

    team1_percentage = (
        round(team1_votes * 100 / total_votes, 2)
        if total_votes > 0 else 0
    )

    team2_percentage = (
        round(team2_votes * 100 / total_votes, 2)
        if total_votes > 0 else 0
    )

    return {
        "match_id": match.id,
        "team1": match.team1,
        "team2": match.team2,
        "team1_votes": team1_votes,
        "team2_votes": team2_votes,
        "total_votes": total_votes,
        "team1_percentage": team1_percentage,
        "team2_percentage": team2_percentage,
        "prediction_open": (
            match.status == "upcoming"
            and not match.is_live
        )
    }


# ==========================================
# HEALTH
# ==========================================

@app.get("/api/health")
def health():
    return {"status": "ok"}


# ==========================================
# SIGNUP
# ==========================================

@app.post("/api/auth/signup")
def signup(
    data: SignupRequest,
    db: Session = Depends(get_db)
):
    existing = db.query(User).filter(
        User.email == data.email
    ).first()

    if existing:
        raise HTTPException(
            status_code=400,
            detail="Email already registered"
        )

    user = User(
        name=data.name,
        email=data.email,
        password=pwd_context.hash(data.password),
        role="fan"
    )

    db.add(user)
    db.commit()
    db.refresh(user)

    return {
        "message": "Signup successful",
        "user": {
            "id": user.id,
            "name": user.name,
            "email": user.email,
            "role": user.role
        }
    }


# ==========================================
# LOGIN
# ==========================================

@app.post("/api/auth/login")
def login(
    data: LoginRequest,
    db: Session = Depends(get_db)
):
    user = db.query(User).filter(
        User.email == data.email
    ).first()

    if not user or not pwd_context.verify(
        data.password,
        user.password
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password"
        )

    token = create_access_token({"sub": user.email})

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "name": user.name,
            "email": user.email,
            "role": user.role
        }
    }


# ==========================================
# PROFILE
# ==========================================

@app.get("/api/auth/me")
def get_my_profile(
    current_user: User = Depends(get_current_user)
):
    return {
        "id": current_user.id,
        "name": current_user.name,
        "email": current_user.email,
        "role": current_user.role
    }


# ==========================================
# TEMPORARY ADMIN SETUP
# ==========================================

@app.put("/api/admin/make-admin")
def make_admin(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    current_user.role = "admin"

    db.commit()
    db.refresh(current_user)

    return {
        "message": "Admin role assigned",
        "role": current_user.role
    }


# ==========================================
# CREATE MATCH
# ==========================================

@app.post("/api/matches")
def create_match(
    data: MatchCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin)
):
    if not data.team1.strip() or not data.team2.strip():
        raise HTTPException(
            status_code=400,
            detail="Team names cannot be empty"
        )

    if not data.venue.strip():
        raise HTTPException(
            status_code=400,
            detail="Venue cannot be empty"
        )

    match = Match(
        team1=data.team1.strip(),
        team2=data.team2.strip(),
        venue=data.venue.strip(),
        status="upcoming",
        team1_runs=0,
        team1_wickets=0,
        team2_runs=0,
        team2_wickets=0,
        current_innings=1,
        is_live=False,
        striker=None,
        non_striker=None
    )

    db.add(match)
    db.commit()
    db.refresh(match)

    return {
        "message": "Match created successfully",
        "match": {
            "id": match.id,
            "team1": match.team1,
            "team2": match.team2,
            "venue": match.venue,
            "status": match.status
        }
    }


# ==========================================
# GET MATCHES
# ==========================================

@app.get("/api/matches")
def get_matches(db: Session = Depends(get_db)):
    matches = db.query(Match).order_by(
        Match.id.desc()
    ).all()

    result = []

    for match in matches:
        team1_stats = calculate_innings_stats(
            db, match.id, 1, match.team1_runs or 0
        )

        team2_stats = calculate_innings_stats(
            db, match.id, 2, match.team2_runs or 0
        )

        result.append({
            "id": match.id,
            "team1": match.team1,
            "team2": match.team2,
            "venue": match.venue,
            "status": match.status,

            "team1_runs": match.team1_runs or 0,
            "team1_wickets": match.team1_wickets or 0,
            "team1_overs": team1_stats["overs"],
            "team1_run_rate": team1_stats["run_rate"],

            "team2_runs": match.team2_runs or 0,
            "team2_wickets": match.team2_wickets or 0,
            "team2_overs": team2_stats["overs"],
            "team2_run_rate": team2_stats["run_rate"],

            "current_innings": match.current_innings,
            "is_live": match.is_live,
            "striker": match.striker,
            "non_striker": match.non_striker,

            "match_result": calculate_match_result(match)
        })

    return result


# ==========================================
# DELETE MATCH
# ==========================================

@app.delete("/api/matches/{match_id}")
def delete_match(
    match_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin)
):
    match = db.query(Match).filter(
        Match.id == match_id
    ).first()

    if not match:
        raise HTTPException(
            status_code=404,
            detail="Match not found"
        )

    db.query(Ball).filter(
        Ball.match_id == match_id
    ).delete(synchronize_session=False)

    # NEW: DELETE MATCH PREDICTIONS
    db.query(Prediction).filter(
        Prediction.match_id == match_id
    ).delete(synchronize_session=False)

    db.delete(match)
    db.commit()

    return {
        "message": "Match deleted successfully",
        "deleted_match_id": match_id
    }


# ==========================================
# ADD BALL - AUTO INNINGS SWITCH
# ==========================================

@app.post("/api/matches/{match_id}/balls")
async def add_ball(
    match_id: int,
    data: BallCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin)
):
    match = db.query(Match).filter(
        Match.id == match_id
    ).first()

    if not match:
        raise HTTPException(
            status_code=404,
            detail="Match not found"
        )

    if match.status == "completed":
        raise HTTPException(
            status_code=400,
            detail="This match is already completed"
        )

    if data.innings not in [1, 2]:
        raise HTTPException(
            status_code=400,
            detail="Innings must be 1 or 2"
        )

    if data.innings != match.current_innings:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Current innings is {match.current_innings}. "
                "Please refresh the match."
            )
        )

    if data.runs < 0 or data.extras < 0:
        raise HTTPException(
            status_code=400,
            detail="Runs and extras cannot be negative"
        )

    if data.wickets < 0 or data.wickets > 1:
        raise HTTPException(
            status_code=400,
            detail="Only one wicket can be added per ball"
        )

    ball_type = data.ball_type.lower().strip()

    if data.is_wide and data.is_no_ball:
        raise HTTPException(
            status_code=400,
            detail="A ball cannot be both wide and no ball"
        )

    if data.is_wide:
        ball_type = "wide"
    elif data.is_no_ball:
        ball_type = "no_ball"

    if ball_type not in [
        "legal", "wide", "no_ball", "bye", "leg_bye"
    ]:
        raise HTTPException(
            status_code=400,
            detail="Invalid ball type"
        )

    actual_wickets = (
        data.wickets
        if data.wickets > 0
        else (1 if data.is_wicket else 0)
    )

    if actual_wickets > 1:
        raise HTTPException(
            status_code=400,
            detail="Only one wicket can be added per ball"
        )

    if actual_wickets > 0:
        if ball_type in ["wide", "no_ball"]:
            raise HTTPException(
                status_code=400,
                detail="Wicket on wide/no-ball is not supported"
            )

        if data.runs != 0 or data.extras != 0:
            raise HTTPException(
                status_code=400,
                detail="For this wicket action, runs and extras must be zero"
            )

    # Current innings score
    if data.innings == 1:
        current_wickets = match.team1_wickets or 0
        current_total = match.team1_runs or 0
    else:
        current_wickets = match.team2_wickets or 0
        current_total = match.team2_runs or 0

    if current_wickets >= 10:
        raise HTTPException(
            status_code=400,
            detail="This innings is already completed"
        )

    # Current batsmen
    current_striker = (
        match.striker or data.batsman.strip()
    )

    current_non_striker = (
        match.non_striker or
        (
            data.non_striker.strip()
            if data.non_striker and data.non_striker.strip()
            else None
        )
    )

    if not current_striker:
        raise HTTPException(
            status_code=400,
            detail="Please enter the striker name"
        )

    if not data.bowler.strip():
        raise HTTPException(
            status_code=400,
            detail="Please enter the bowler name"
        )

    if (
        current_non_striker
        and current_striker.lower() == current_non_striker.lower()
    ):
        raise HTTPException(
            status_code=400,
            detail="Striker and non-striker cannot be the same"
        )

    # Check if this wicket ends the innings
    innings_will_be_all_out = (
        current_wickets + actual_wickets >= 10
    )

    # New batsman is needed only when innings continues
    if actual_wickets > 0 and not innings_will_be_all_out:
        if not data.new_batsman or not data.new_batsman.strip():
            raise HTTPException(
                status_code=400,
                detail="Please enter the new batsman name"
            )

        incoming_name = data.new_batsman.strip()

        if incoming_name.lower() == current_striker.lower():
            raise HTTPException(
                status_code=400,
                detail="New batsman cannot be the dismissed batsman"
            )

        if (
            current_non_striker
            and incoming_name.lower() == current_non_striker.lower()
        ):
            raise HTTPException(
                status_code=400,
                detail="New batsman cannot be the non-striker"
            )

    # Ball sequence
    last_ball = db.query(Ball).filter(
        Ball.match_id == match_id
    ).order_by(Ball.seq.desc()).first()

    next_seq = last_ball.seq + 1 if last_ball else 1

    legal_count = db.query(Ball).filter(
        Ball.match_id == match_id,
        Ball.innings == data.innings,
        Ball.ball_type.notin_(ILLEGAL_BALLS)
    ).count()

    over_number = legal_count // 6

    if ball_type in ILLEGAL_BALLS:
        ball_number = legal_count % 6
    else:
        ball_number = (legal_count % 6) + 1

    # Save ball
    new_ball = Ball(
        match_id=match_id,
        innings=data.innings,
        seq=next_seq,
        over_number=over_number,
        ball_number=ball_number,
        batsman=current_striker,
        bowler=data.bowler.strip(),
        runs=data.runs,
        extras=data.extras,
        wickets=actual_wickets,
        ball_type=ball_type,
        commentary=data.commentary
    )

    db.add(new_ball)

    # Update team score
    total_runs = data.runs + data.extras

    if data.innings == 1:
        match.team1_runs = current_total + total_runs
        match.team1_wickets = current_wickets + actual_wickets
    else:
        match.team2_runs = current_total + total_runs
        match.team2_wickets = current_wickets + actual_wickets

    match.status = "live"
    match.is_live = True

    # Wicket and strike handling
    if actual_wickets > 0:
        if innings_will_be_all_out:
            match.striker = None
            match.non_striker = None
        else:
            match.striker = data.new_batsman.strip()
            match.non_striker = current_non_striker
    else:
        match.striker = current_striker
        match.non_striker = current_non_striker

        completed_runs = 0

        if ball_type in ["legal", "bye", "leg_bye"]:
            completed_runs = data.runs + data.extras
        elif ball_type == "wide":
            completed_runs = max(data.extras - 1, 0)
        elif ball_type == "no_ball":
            completed_runs = (
                data.runs + max(data.extras - 1, 0)
            )

        if completed_runs % 2 == 1 and match.non_striker:
            rotate_strike(match)

        is_legal_delivery = ball_type not in ILLEGAL_BALLS

        if (
            is_legal_delivery
            and (legal_count + 1) % 6 == 0
            and match.non_striker
        ):
            rotate_strike(match)

    # ======================================
    # AUTOMATIC INNINGS SWITCH / MATCH END
    # ======================================

    innings_completed = False
    match_completed = False

    if data.innings == 1:
        if match.team1_wickets >= 10:
            innings_completed = True

            match.current_innings = 2
            match.striker = None
            match.non_striker = None
            match.status = "live"
            match.is_live = True

    else:
        target = (match.team1_runs or 0) + 1
        second_innings_score = match.team2_runs or 0

        if (
            second_innings_score >= target
            or match.team2_wickets >= 10
        ):
            innings_completed = True
            match_completed = True

            match.status = "completed"
            match.is_live = False
            match.striker = None
            match.non_striker = None

    # Commit changes
    try:
        db.commit()
        db.refresh(new_ball)
        db.refresh(match)

    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=500,
            detail="Unable to save ball. Please try again."
        )

    # Current innings stats
    current_total = (
        match.team1_runs
        if data.innings == 1
        else match.team2_runs
    )

    stats = calculate_innings_stats(
        db,
        match_id,
        data.innings,
        current_total or 0
    )

    result = calculate_match_result(match)

    event = {
        "type": "ball",
        "seq": new_ball.seq,
        "innings": new_ball.innings,
        "over_number": new_ball.over_number,
        "ball_number": new_ball.ball_number,
        "batsman": new_ball.batsman,
        "bowler": new_ball.bowler,
        "runs": new_ball.runs,
        "extras": new_ball.extras,
        "wickets": new_ball.wickets,
        "ball_type": new_ball.ball_type,
        "commentary": new_ball.commentary,

        "striker": match.striker,
        "non_striker": match.non_striker,
        "current_innings": match.current_innings,

        "innings_completed": innings_completed,
        "match_completed": match_completed,
        "match_result": result,

        "overs": stats["overs"],
        "legal_balls": stats["legal_balls"],
        "run_rate": stats["run_rate"],

        "score": {
            "team1": (
                f"{match.team1_runs}/{match.team1_wickets}"
            ),
            "team2": (
                f"{match.team2_runs}/{match.team2_wickets}"
            )
        }
    }

    await manager.broadcast(match_id, event)

    if match_completed:
        message = "Match completed automatically"
    elif data.innings == 1 and innings_completed:
        message = "First innings completed. Second innings started."
    elif actual_wickets > 0:
        message = "Wicket added successfully"
    else:
        message = "Ball added successfully"

    return {
        "message": message,
        "ball": event,
        "score": event["score"],
        "overs": stats["overs"],
        "legal_balls": stats["legal_balls"],
        "run_rate": stats["run_rate"],
        "striker": match.striker,
        "non_striker": match.non_striker,
        "current_innings": match.current_innings,
        "innings_completed": innings_completed,
        "match_completed": match_completed,
        "match_result": result
    }


# ==========================================
# FINISH MATCH
# ==========================================

@app.post("/api/matches/{match_id}/finish")
async def finish_match(
    match_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin)
):
    match = db.query(Match).filter(
        Match.id == match_id
    ).first()

    if not match:
        raise HTTPException(
            status_code=404,
            detail="Match not found"
        )

    if match.status == "completed":
        raise HTTPException(
            status_code=400,
            detail="Match is already completed"
        )

    first_innings = get_balls(db, match_id, 1)
    second_innings = get_balls(db, match_id, 2)

    if not first_innings or not second_innings:
        raise HTTPException(
            status_code=400,
            detail=(
                "Both innings must have at least "
                "one ball before finishing"
            )
        )

    match.status = "completed"
    match.is_live = False
    match.striker = None
    match.non_striker = None

    db.commit()
    db.refresh(match)

    result = calculate_match_result(match)

    event = {
        "type": "match_completed",
        "match_id": match.id,
        "status": "completed",
        "match_result": result
    }

    await manager.broadcast(match_id, event)

    return {
        "message": "Match completed successfully",
        "match_id": match.id,
        "status": match.status,
        "match_result": result
    }


# ==========================================
# BALL HISTORY
# ==========================================

@app.get("/api/matches/{match_id}/balls")
def get_ball_history(
    match_id: int,
    since: int = 0,
    db: Session = Depends(get_db)
):
    match = db.query(Match).filter(
        Match.id == match_id
    ).first()

    if not match:
        raise HTTPException(
            status_code=404,
            detail="Match not found"
        )

    balls = db.query(Ball).filter(
        Ball.match_id == match_id,
        Ball.seq > since
    ).order_by(Ball.seq.asc()).all()

    return {
        "match_id": match_id,
        "total_balls": len(balls),
        "striker": match.striker,
        "non_striker": match.non_striker,
        "current_innings": match.current_innings,
        "status": match.status,
        "balls": [
            {
                "seq": ball.seq,
                "innings": ball.innings,
                "over_number": ball.over_number,
                "ball_number": ball.ball_number,
                "batsman": ball.batsman,
                "bowler": ball.bowler,
                "runs": ball.runs,
                "extras": ball.extras,
                "wickets": ball.wickets,
                "ball_type": ball.ball_type,
                "commentary": ball.commentary
            }
            for ball in balls
        ]
    }


# ==========================================
# ADVANCED SCORECARD
# ==========================================

@app.get("/api/matches/{match_id}/scorecard")
def get_scorecard(
    match_id: int,
    innings: int = Query(None, ge=1, le=2),
    total_overs: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db)
):
    match = db.query(Match).filter(
        Match.id == match_id
    ).first()

    if not match:
        raise HTTPException(
            status_code=404,
            detail="Match not found"
        )

    selected_innings = innings or match.current_innings

    if selected_innings not in [1, 2]:
        raise HTTPException(
            status_code=400,
            detail="Innings must be 1 or 2"
        )

    balls = get_balls(db, match_id, selected_innings)

    total_runs = (
        match.team1_runs or 0
        if selected_innings == 1
        else match.team2_runs or 0
    )

    total_wickets = (
        match.team1_wickets or 0
        if selected_innings == 1
        else match.team2_wickets or 0
    )

    stats = calculate_innings_stats(
        db, match_id, selected_innings, total_runs
    )

    batting = calculate_batting_stats(balls)
    bowling = calculate_bowling_stats(balls)
    partnership = calculate_partnership(balls)

    target = (
        (match.team1_runs or 0) + 1
        if selected_innings == 2
        else None
    )

    remaining_runs = (
        target - total_runs
        if target is not None
        else None
    )

    remaining_balls = (
        total_overs * 6 - stats["legal_balls"]
    )

    required_run_rate = None

    if (
        selected_innings == 2
        and remaining_balls > 0
        and remaining_runs is not None
    ):
        required_run_rate = round(
            max(remaining_runs, 0) / (remaining_balls / 6),
            2
        )

    return {
        "match_id": match.id,
        "team1": match.team1,
        "team2": match.team2,
        "venue": match.venue,
        "status": match.status,
        "match_result": calculate_match_result(match),
        "innings": selected_innings,
        "batting_team": (
            match.team1
            if selected_innings == 1
            else match.team2
        ),
        "bowling_team": (
            match.team2
            if selected_innings == 1
            else match.team1
        ),
        "score": {
            "runs": total_runs,
            "wickets": total_wickets,
            "overs": stats["overs"],
            "legal_balls": stats["legal_balls"]
        },
        "crr": stats["run_rate"],
        "target": target,
        "runs_required": remaining_runs,
        "total_overs": total_overs,
        "balls_remaining": max(remaining_balls, 0),
        "rrr": required_run_rate,
        "batting": batting,
        "bowling": bowling,
        "partnership": partnership,
        "striker": (
            match.striker
            if selected_innings == match.current_innings
            else None
        ),
        "non_striker": (
            match.non_striker
            if selected_innings == match.current_innings
            else None
        )
    }


# ==========================================
# ADMIN DASHBOARD
# ==========================================

@app.get("/api/admin/dashboard")
def admin_dashboard(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin)
):
    matches = db.query(Match).order_by(
        Match.id.desc()
    ).all()

    total_matches = len(matches)

    live_matches = sum(
        1 for m in matches if m.status == "live"
    )

    upcoming_matches = sum(
        1 for m in matches if m.status == "upcoming"
    )

    completed_matches = sum(
        1 for m in matches if m.status == "completed"
    )

    total_users = db.query(User).count()

    total_runs = sum(
        (m.team1_runs or 0) + (m.team2_runs or 0)
        for m in matches
    )

    recent_matches = []

    for match in matches[:5]:
        recent_matches.append({
            "id": match.id,
            "team1": match.team1,
            "team2": match.team2,
            "venue": match.venue,
            "status": match.status,
            "team1_runs": match.team1_runs or 0,
            "team1_wickets": match.team1_wickets or 0,
            "team2_runs": match.team2_runs or 0,
            "team2_wickets": match.team2_wickets or 0
        })

    return {
        "total_matches": total_matches,
        "live_matches": live_matches,
        "upcoming_matches": upcoming_matches,
        "completed_matches": completed_matches,
        "total_users": total_users,
        "total_runs": total_runs,
        "recent_matches": recent_matches
    }


# ==========================================
# UPDATE MATCH
# ==========================================

@app.put("/api/matches/{match_id}")
def update_match(
    match_id: int,
    data: MatchUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin)
):
    match = db.query(Match).filter(
        Match.id == match_id
    ).first()

    if not match:
        raise HTTPException(
            status_code=404,
            detail="Match not found"
        )

    if match.status == "completed":
        raise HTTPException(
            status_code=400,
            detail="Completed match cannot be edited"
        )

    update_data = data.dict(exclude_unset=True)

    for field, value in update_data.items():
        if value is not None:
            value = value.strip()

            if not value:
                raise HTTPException(
                    status_code=400,
                    detail=f"{field} cannot be empty"
                )

            setattr(match, field, value)

    db.commit()
    db.refresh(match)

    return {
        "message": "Match updated successfully",
        "match": {
            "id": match.id,
            "team1": match.team1,
            "team2": match.team2,
            "venue": match.venue,
            "status": match.status
        }
    }


# ==========================================
# START MATCH
# ==========================================

@app.post("/api/matches/{match_id}/start")
async def start_match(
    match_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin)
):
    match = db.query(Match).filter(
        Match.id == match_id
    ).first()

    if not match:
        raise HTTPException(
            status_code=404,
            detail="Match not found"
        )

    if match.status == "completed":
        raise HTTPException(
            status_code=400,
            detail="Completed match cannot be started"
        )

    if match.status == "live":
        raise HTTPException(
            status_code=400,
            detail="Match is already live"
        )

    match.status = "live"
    match.is_live = True

    db.commit()
    db.refresh(match)

    event = {
        "type": "match_started",
        "match_id": match.id,
        "status": match.status,
        "prediction_open": False
    }

    await manager.broadcast(match_id, event)

    return {
        "message": "Match started successfully",
        "match_id": match.id,
        "status": match.status
    }


# ==========================================
# NEW FEATURE: SUBMIT MATCH PREDICTION
# ==========================================

@app.post("/api/matches/{match_id}/predictions")
async def submit_prediction(
    match_id: int,
    data: PredictionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    match = db.query(Match).filter(
        Match.id == match_id
    ).first()

    if not match:
        raise HTTPException(
            status_code=404,
            detail="Match not found"
        )

    # Prediction only before match starts
    if match.status != "upcoming" or match.is_live:
        raise HTTPException(
            status_code=400,
            detail="Predictions are closed. Match has already started."
        )

    selected_team = data.predicted_winner.strip()

    # Validate selected team
    if selected_team.lower() == match.team1.strip().lower():
        selected_team = match.team1
    elif selected_team.lower() == match.team2.strip().lower():
        selected_team = match.team2
    else:
        raise HTTPException(
            status_code=400,
            detail="Please select a valid team"
        )

    # Check existing prediction
    existing = db.query(Prediction).filter(
        Prediction.user_id == current_user.id,
        Prediction.match_id == match_id
    ).first()

    if existing:
        raise HTTPException(
            status_code=400,
            detail="You have already predicted for this match"
        )

    prediction = Prediction(
        user_id=current_user.id,
        match_id=match_id,
        predicted_winner=selected_team
    )

    db.add(prediction)

    try:
        db.commit()
        db.refresh(prediction)

    except IntegrityError:
        db.rollback()

        raise HTTPException(
            status_code=400,
            detail="You have already predicted for this match"
        )

    # Updated voting statistics
    vote_stats = get_prediction_stats(db, match)

    # Real-time prediction event
    event = {
        "type": "prediction_update",
        **vote_stats
    }

    await manager.broadcast(match_id, event)

    return {
        "message": "Prediction submitted successfully",
        "your_prediction": selected_team,
        "votes": vote_stats
    }


# ==========================================
# NEW FEATURE: GET PREDICTION RESULTS
# ==========================================

@app.get("/api/matches/{match_id}/predictions")
def get_predictions(
    match_id: int,
    db: Session = Depends(get_db)
):
    match = db.query(Match).filter(
        Match.id == match_id
    ).first()

    if not match:
        raise HTTPException(
            status_code=404,
            detail="Match not found"
        )

    return get_prediction_stats(db, match)


# ==========================================
# NEW FEATURE: GET MY PREDICTION
# ==========================================

@app.get("/api/matches/{match_id}/my-prediction")
def get_my_prediction(
    match_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    match = db.query(Match).filter(
        Match.id == match_id
    ).first()

    if not match:
        raise HTTPException(
            status_code=404,
            detail="Match not found"
        )

    prediction = db.query(Prediction).filter(
        Prediction.match_id == match_id,
        Prediction.user_id == current_user.id
    ).first()

    return {
        "match_id": match_id,
        "has_predicted": prediction is not None,
        "predicted_winner": (
            prediction.predicted_winner
            if prediction else None
        )
    }


# ==========================================
# WEBSOCKET
# ==========================================

@app.websocket("/ws")
async def live_score(
    websocket: WebSocket,
    matchId: int = Query(...),
    since: int = 0
):
    db = SessionLocal()

    try:
        match = db.query(Match).filter(
            Match.id == matchId
        ).first()

        if not match:
            await websocket.close(code=1008)
            return

        await manager.connect(matchId, websocket)

        previous_balls = db.query(Ball).filter(
            Ball.match_id == matchId,
            Ball.seq > since
        ).order_by(Ball.seq.asc()).all()

        for ball in previous_balls:
            await websocket.send_json({
                "type": "ball",
                "seq": ball.seq,
                "innings": ball.innings,
                "over_number": ball.over_number,
                "ball_number": ball.ball_number,
                "batsman": ball.batsman,
                "bowler": ball.bowler,
                "runs": ball.runs,
                "extras": ball.extras,
                "wickets": ball.wickets,
                "ball_type": ball.ball_type,
                "commentary": ball.commentary
            })

        await websocket.send_json({
            "type": "strike_update",
            "striker": match.striker,
            "non_striker": match.non_striker,
            "current_innings": match.current_innings,
            "status": match.status
        })

        # NEW: SEND CURRENT PREDICTION STATS ON CONNECT
        prediction_stats = get_prediction_stats(db, match)

        await websocket.send_json({
            "type": "prediction_update",
            **prediction_stats
        })

        while True:
            await websocket.receive_text()

    except WebSocketDisconnect:
        manager.disconnect(matchId, websocket)

    except Exception as error:
        print("WebSocket error:", error)
        manager.disconnect(matchId, websocket)

    finally:
        db.close()
