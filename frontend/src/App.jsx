import { useEffect, useState, useCallback } from "react";
import "./App.css";

const API = "https://krikbuzz-live-uo8m.onrender.com";
const WS = "wss://krikbuzz-live-uo8m.onrender.com";

function App() {
  const [matches, setMatches] = useState([]);
  const [balls, setBalls] = useState({});
  const [scorecards, setScorecards] = useState({});
  const [predictions, setPredictions] = useState({});
  const [myPredictions, setMyPredictions] = useState({});
  const [predicting, setPredicting] = useState({});
  const [expandedMatch, setExpandedMatch] = useState(null);

  const [loading, setLoading] = useState(true);
  const [loadingScorecard, setLoadingScorecard] = useState(false);

  const [showLogin, setShowLogin] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [user, setUser] = useState(null);
  const [message, setMessage] = useState("");
  const [filter, setFilter] = useState("all");

  // SCORING
  const [batsman, setBatsman] = useState("Rohit Sharma");
  const [nonStriker, setNonStriker] = useState("Virat Kohli");
  const [newBatsman, setNewBatsman] = useState("");
  const [bowler, setBowler] = useState("Jasprit Bumrah");
  const [scoring, setScoring] = useState(false);

  // ADMIN
  const [showAdmin, setShowAdmin] = useState(false);
  const [adminStats, setAdminStats] = useState(null);
  const [adminLoading, setAdminLoading] = useState(false);

  // MATCH FORM
  const [showMatchForm, setShowMatchForm] = useState(false);
  const [editingMatch, setEditingMatch] = useState(null);
  const [team1, setTeam1] = useState("");
  const [team2, setTeam2] = useState("");
  const [venue, setVenue] = useState("");
  const [savingMatch, setSavingMatch] = useState(false);

  const isAdmin = user?.role === "admin";

  function authHeaders() {
    const token = localStorage.getItem("token");

    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }

  // LOAD USER
  const loadUser = useCallback(async () => {
    const savedToken = localStorage.getItem("token");

    if (!savedToken) {
      setUser(null);
      return;
    }

    try {
      const response = await fetch(`${API}/api/auth/me`, {
        headers: { Authorization: `Bearer ${savedToken}` },
      });

      if (!response.ok) {
        localStorage.removeItem("token");
        setUser(null);
        setMyPredictions({});
        return;
      }

      const userData = await response.json();
      setUser(userData);
    } catch (error) {
      console.log("User profile error:", error.message);
    }
  }, []);

  // LOAD PUBLIC PREDICTIONS + USER'S PREVIOUS PREDICTION
  const loadPredictions = useCallback(async (matchId) => {
    try {
      const savedToken = localStorage.getItem("token");

      const requests = [
        fetch(`${API}/api/matches/${matchId}/predictions`),
      ];

      if (savedToken) {
        requests.push(
          fetch(`${API}/api/matches/${matchId}/my-prediction`, {
            headers: {
              Authorization: `Bearer ${savedToken}`,
            },
          })
        );
      }

      const responses = await Promise.all(requests);

      if (responses[0].ok) {
        const predictionData = await responses[0].json();

        setPredictions((previous) => ({
          ...previous,
          [matchId]: predictionData,
        }));
      }

      if (savedToken && responses[1]?.ok) {
        const myData = await responses[1].json();

        setMyPredictions((previous) => ({
          ...previous,
          [matchId]: myData.has_predicted
            ? myData.predicted_winner
            : null,
        }));
      }
    } catch (error) {
      console.log("Prediction loading error:", error.message);
    }
  }, []);

  // LOAD MATCHES, BALLS, SCORECARDS AND PREDICTIONS
  const loadMatches = useCallback(async () => {
    try {
      const response = await fetch(`${API}/api/matches`);

      if (!response.ok) {
        throw new Error("Unable to load matches");
      }

      const data = await response.json();
      setMatches(data);

      const savedToken = localStorage.getItem("token");

      const results = await Promise.all(
        data.map(async (match) => {
          try {
            const requests = [
              fetch(`${API}/api/matches/${match.id}/balls?since=0`),
              fetch(`${API}/api/matches/${match.id}/scorecard`),
              fetch(`${API}/api/matches/${match.id}/predictions`),
            ];

            if (savedToken) {
              requests.push(
                fetch(
                  `${API}/api/matches/${match.id}/my-prediction`,
                  {
                    headers: {
                      Authorization: `Bearer ${savedToken}`,
                    },
                  }
                )
              );
            }

            const responses = await Promise.all(requests);

            const ballData = responses[0].ok
              ? await responses[0].json()
              : { balls: [] };

            const scoreData = responses[1].ok
              ? await responses[1].json()
              : null;

            const predictionData = responses[2].ok
              ? await responses[2].json()
              : null;

            let myPredictionData = null;

            if (savedToken && responses[3]?.ok) {
              myPredictionData = await responses[3].json();
            }

            return {
              id: match.id,
              balls: ballData.balls || [],
              scorecard: scoreData,
              prediction: predictionData,
              myPrediction: myPredictionData,
            };
          } catch (error) {
            console.log(
              `Match ${match.id} loading error:`,
              error.message
            );

            return {
              id: match.id,
              balls: [],
              scorecard: null,
              prediction: null,
              myPrediction: null,
            };
          }
        })
      );

      const ballMap = {};
      const scoreMap = {};
      const predictionMap = {};
      const myPredictionMap = {};

      results.forEach((item) => {
        ballMap[item.id] = item.balls;

        if (item.scorecard) {
          scoreMap[item.id] = item.scorecard;
        }

        if (item.prediction) {
          predictionMap[item.id] = item.prediction;
        }

        if (item.myPrediction?.has_predicted) {
          myPredictionMap[item.id] =
            item.myPrediction.predicted_winner;
        }
      });

      setBalls(ballMap);
      setScorecards(scoreMap);
      setPredictions(predictionMap);

      if (savedToken) {
        setMyPredictions(myPredictionMap);
      } else {
        setMyPredictions({});
      }
    } catch (error) {
      console.log("Backend error:", error.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // SUBMIT MATCH WINNER PREDICTION
  async function submitPrediction(match, selectedTeam) {
    const savedToken = localStorage.getItem("token");

    if (!savedToken) {
      setMessage("Please login to predict the match winner.");
      setShowLogin(true);
      return;
    }

    if (match.status !== "upcoming" || match.is_live) {
      setMessage("Predictions are closed. Match has already started.");
      return;
    }

    if (myPredictions[match.id]) {
      setMessage("You have already submitted your prediction.");
      return;
    }

    if (predicting[match.id]) return;

    try {
      setPredicting((previous) => ({
        ...previous,
        [match.id]: true,
      }));

      const response = await fetch(
        `${API}/api/matches/${match.id}/predictions`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            predicted_winner: selectedTeam,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : "Prediction failed"
        );
      }

      // SAVE USER'S VOTE IN FRONTEND STATE
      setMyPredictions((previous) => ({
        ...previous,
        [match.id]: selectedTeam,
      }));

      // UPDATE VOTING RESULTS
      if (data.votes) {
        setPredictions((previous) => ({
          ...previous,
          [match.id]: {
            ...previous[match.id],
            ...data.votes,
          },
        }));
      }

      setMessage(`Your prediction submitted: ${selectedTeam}!`);

      // CONFIRM PREDICTION FROM BACKEND
      await loadPredictions(match.id);
    } catch (error) {
      setMessage(error.message);

      if (
        error.message.toLowerCase().includes("already") ||
        error.message.toLowerCase().includes("duplicate")
      ) {
        await loadPredictions(match.id);
      }
    } finally {
      setPredicting((previous) => ({
        ...previous,
        [match.id]: false,
      }));
    }
  }

  // LOAD ONE SCORECARD
  const loadScorecard = useCallback(async (matchId) => {
    try {
      setLoadingScorecard(true);

      const response = await fetch(
        `${API}/api/matches/${matchId}/scorecard`
      );

      if (!response.ok) {
        throw new Error("Unable to load scorecard");
      }

      const data = await response.json();

      setScorecards((previous) => ({
        ...previous,
        [matchId]: data,
      }));
    } catch (error) {
      console.log("Scorecard error:", error.message);
    } finally {
      setLoadingScorecard(false);
    }
  }, []);

  function toggleScorecard(matchId) {
    if (expandedMatch === matchId) {
      setExpandedMatch(null);
    } else {
      setExpandedMatch(matchId);
      loadScorecard(matchId);
    }
  }

  // ADMIN DASHBOARD
  const loadAdminDashboard = useCallback(async () => {
    if (!isAdmin) return;

    try {
      setAdminLoading(true);

      const response = await fetch(`${API}/api/admin/dashboard`, {
        headers: authHeaders(),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Unable to load dashboard");
      }

      setAdminStats(data);
    } catch (error) {
      setMessage("Admin Dashboard: " + error.message);
    } finally {
      setAdminLoading(false);
    }
  }, [isAdmin]);

  // MATCH RESULT
  function getMatchResult(match) {
    if (match.status !== "completed") return "";

    const team1Runs = Number(match.team1_runs || 0);
    const team2Runs = Number(match.team2_runs || 0);
    const team2Wickets = Number(match.team2_wickets || 0);

    if (team1Runs > team2Runs) {
      return `${match.team1} won by ${team1Runs - team2Runs} runs!`;
    }

    if (team2Runs > team1Runs) {
      return `${match.team2} won by ${10 - team2Wickets} wickets!`;
    }

    return "Match Tied!";
  }

  // ADD BALL
  async function addBall(match, type, runs = 0) {
    const savedToken = localStorage.getItem("token");

    if (!savedToken) {
      setMessage("Please login first.");
      setShowLogin(true);
      return;
    }

    if (!isAdmin) {
      setMessage("Only admin can update live scores.");
      return;
    }

    if (scoring) return;

    const strikerName = batsman.trim();
    const nonStrikerName = nonStriker.trim();
    const bowlerName = bowler.trim();
    const incomingBatsman = newBatsman.trim();

    const innings = Number(match.current_innings || 1);

    const currentWickets =
      innings === 1
        ? Number(match.team1_wickets || 0)
        : Number(match.team2_wickets || 0);

    const isTenthWicket =
      type === "wicket" && currentWickets >= 9;

    if (match.status === "completed") {
      setMessage("This match is already completed.");
      return;
    }

    if (!strikerName || !nonStrikerName || !bowlerName) {
      setMessage("Please enter striker, non-striker and bowler name.");
      return;
    }

    if (strikerName.toLowerCase() === nonStrikerName.toLowerCase()) {
      setMessage("Striker and non-striker must be different.");
      return;
    }

    if (type === "wicket" && !isTenthWicket) {
      if (!incomingBatsman) {
        setMessage("Please enter New Batsman name first.");
        return;
      }

      if (
        incomingBatsman.toLowerCase() === strikerName.toLowerCase() ||
        incomingBatsman.toLowerCase() === nonStrikerName.toLowerCase()
      ) {
        setMessage("New batsman must be different from current batsmen.");
        return;
      }
    }

    let selectedBallType = "legal";

    if (type === "wide") selectedBallType = "wide";
    if (type === "no_ball") selectedBallType = "no_ball";

    const payload = {
      innings,
      batsman: strikerName,
      non_striker: nonStrikerName,
      bowler: bowlerName,
      new_batsman:
        type === "wicket" && !isTenthWicket
          ? incomingBatsman
          : null,
      runs: type === "normal" ? runs : 0,
      extras:
        type === "wide" || type === "no_ball" ? 1 : 0,
      ball_type: selectedBallType,
      is_wicket: type === "wicket",
      is_wide: type === "wide",
      is_no_ball: type === "no_ball",
      wickets: type === "wicket" ? 1 : 0,
      commentary:
        type === "wicket"
          ? isTenthWicket
            ? `${strikerName} is OUT! Innings completed - All Out!`
            : `${strikerName} is OUT! New batsman: ${incomingBatsman}`
          : type === "wide"
          ? "Wide ball!"
          : type === "no_ball"
          ? "No ball!"
          : runs === 4
          ? "FOUR! Excellent shot!"
          : runs === 6
          ? "SIX! Massive hit!"
          : `${runs} run${runs === 1 ? "" : "s"} scored.`,
    };

    try {
      setScoring(true);
      setMessage(type === "wicket" ? "Adding wicket..." : "Adding ball...");

      const response = await fetch(
        `${API}/api/matches/${match.id}/balls`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify(payload),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : JSON.stringify(data.detail || data)
        );
      }

      if (Number(data.current_innings) === 2) {
        setBatsman("");
        setNonStriker("");
        setNewBatsman("");
        setMessage(
          `FIRST INNINGS COMPLETED! Enter ${match.team2}'s batting players.`
        );
      } else if (data.status === "completed") {
        setBatsman("");
        setNonStriker("");
        setNewBatsman("");
        setMessage("MATCH COMPLETED!");
      } else {
        if (data.striker !== undefined && data.striker !== null) {
          setBatsman(data.striker);
        }

        if (
          data.non_striker !== undefined &&
          data.non_striker !== null
        ) {
          setNonStriker(data.non_striker);
        }

        if (type === "wicket") {
          setNewBatsman("");
          setMessage(
            `WICKET ADDED! New striker: ${data.striker || incomingBatsman}`
          );
        } else {
          setMessage(
            `${selectedBallType.toUpperCase()} added successfully! Over: ${
              data.overs || ""
            }`
          );
        }
      }

      await loadMatches();

      if (expandedMatch === match.id) {
        await loadScorecard(match.id);
      }

      await loadAdminDashboard();
    } catch (error) {
      console.error("ADD BALL ERROR:", error);
      setMessage("Error: " + error.message);
      alert("Ball add failed: " + error.message);
    } finally {
      setScoring(false);
    }
  }

  // CREATE OR UPDATE MATCH
  async function handleSaveMatch(e) {
    e.preventDefault();

    if (!isAdmin) {
      setMessage("Admin access required.");
      return;
    }

    if (!team1.trim() || !team2.trim() || !venue.trim()) {
      setMessage("Please fill all match details.");
      return;
    }

    if (team1.trim().toLowerCase() === team2.trim().toLowerCase()) {
      setMessage("Both teams cannot have the same name.");
      return;
    }

    try {
      setSavingMatch(true);

      const isEditing = Boolean(editingMatch);

      const url = isEditing
        ? `${API}/api/matches/${editingMatch.id}`
        : `${API}/api/matches`;

      const response = await fetch(url, {
        method: isEditing ? "PUT" : "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          team1: team1.trim(),
          team2: team2.trim(),
          venue: venue.trim(),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Unable to save match");
      }

      setMessage(
        isEditing
          ? "Match updated successfully!"
          : "New match created successfully!"
      );

      resetMatchForm();
      await loadMatches();
      await loadAdminDashboard();
    } catch (error) {
      setMessage("Error: " + error.message);
    } finally {
      setSavingMatch(false);
    }
  }

  function resetMatchForm() {
    setShowMatchForm(false);
    setEditingMatch(null);
    setTeam1("");
    setTeam2("");
    setVenue("");
  }

  function openEditMatch(match) {
    setEditingMatch(match);
    setTeam1(match.team1 || "");
    setTeam2(match.team2 || "");
    setVenue(match.venue || "");
    setShowMatchForm(true);
    setShowAdmin(true);
  }

  // START MATCH
  async function startMatch(matchId) {
    if (!window.confirm("Are you sure you want to start this match?")) {
      return;
    }

    try {
      const response = await fetch(
        `${API}/api/matches/${matchId}/start`,
        {
          method: "POST",
          headers: authHeaders(),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Unable to start match");
      }

      setMessage("Match started successfully!");
      await loadMatches();
      await loadAdminDashboard();
    } catch (error) {
      setMessage("Error: " + error.message);
    }
  }

  // FINISH MATCH
  async function finishMatch(matchId) {
    if (!window.confirm("Are you sure you want to finish this match?")) {
      return;
    }

    try {
      const response = await fetch(
        `${API}/api/matches/${matchId}/finish`,
        {
          method: "POST",
          headers: authHeaders(),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Unable to finish match");
      }

      setMessage("Match finished successfully!");
      await loadMatches();
      await loadAdminDashboard();
    } catch (error) {
      setMessage("Error: " + error.message);
    }
  }

  // DELETE MATCH
  async function deleteMatch(matchId) {
    if (!window.confirm("Delete this match permanently?")) {
      return;
    }

    try {
      const response = await fetch(
        `${API}/api/matches/${matchId}`,
        {
          method: "DELETE",
          headers: authHeaders(),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Unable to delete match");
      }

      setMessage("Match deleted successfully!");

      if (expandedMatch === matchId) {
        setExpandedMatch(null);
      }

      await loadMatches();
      await loadAdminDashboard();
    } catch (error) {
      setMessage("Error: " + error.message);
    }
  }

  // LOGIN
  async function handleLogin(e) {
    e.preventDefault();
    setMessage("Logging in...");

    try {
      const response = await fetch(`${API}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Login failed");
      }

      // SAVE TOKEN
      localStorage.setItem("token", data.access_token);

      // LOAD USER PROFILE
      const profileResponse = await fetch(`${API}/api/auth/me`, {
        headers: {
          Authorization: `Bearer ${data.access_token}`,
        },
      });

      if (!profileResponse.ok) {
        throw new Error("Unable to load user profile.");
      }

      const profileData = await profileResponse.json();
      setUser(profileData);

      // CLOSE LOGIN AND CLEAR INPUTS
      setShowLogin(false);
      setEmail("");
      setPassword("");

      setMessage("Login successful!");

      // IMPORTANT: LOAD ALL PREVIOUS USER PREDICTIONS AFTER LOGIN
      await loadMatches();

      if (profileData.role === "admin") {
        await loadAdminDashboard();
      }
    } catch (error) {
      setMessage(error.message);
    }
  }

  // LOGOUT
  function handleLogout() {
    localStorage.removeItem("token");

    setUser(null);
    setShowAdmin(false);
    setAdminStats(null);

    // CLEAR ONLY CURRENT USER'S FRONTEND PREDICTION DATA
    setMyPredictions({});
    setPredicting({});

    setMessage("Logged out successfully");
  }

  // INITIAL LOAD
  useEffect(() => {
    loadMatches();
    loadUser();
  }, [loadMatches, loadUser]);

  // ADMIN STATS
  useEffect(() => {
    if (isAdmin && showAdmin) {
      loadAdminDashboard();
    }
  }, [isAdmin, showAdmin, loadAdminDashboard]);

  // WEBSOCKET AND AUTO REFRESH
  useEffect(() => {
    let active = true;
    const sockets = [];
    const reconnectTimers = [];

    const refreshInterval = setInterval(() => {
      if (active) loadMatches();
    }, 5000);

    function connectSocket(matchId) {
      if (!active) return;

      const socket = new WebSocket(
        `${WS}/ws?matchId=${matchId}&since=0`
      );

      sockets.push(socket);

      socket.onopen = () => {
        console.log("Live connected:", matchId);
      };

      socket.onmessage = () => {
        if (active) {
          loadMatches();
          loadPredictions(matchId);

          if (expandedMatch === matchId) {
            loadScorecard(matchId);
          }
        }
      };

      socket.onerror = (error) => {
        console.log("WebSocket error:", error);
      };

      socket.onclose = () => {
        if (active) {
          const timer = setTimeout(() => {
            connectSocket(matchId);
          }, 3000);

          reconnectTimers.push(timer);
        }
      };
    }

    async function startSockets() {
      try {
        const response = await fetch(`${API}/api/matches`);

        if (!response.ok) return;

        const data = await response.json();

        if (!active) return;

        data.forEach((match) => connectSocket(match.id));
      } catch (error) {
        console.log("Socket setup error:", error);
      }
    }

    startSockets();

    return () => {
      active = false;
      clearInterval(refreshInterval);
      reconnectTimers.forEach(clearTimeout);

      sockets.forEach((socket) => {
        socket.onclose = null;
        socket.close();
      });
    };
  }, [
    loadMatches,
    loadScorecard,
    loadPredictions,
    expandedMatch,
  ]);

  // AUTO REFRESH EXPANDED SCORECARD
  useEffect(() => {
    if (!expandedMatch) return;

    loadScorecard(expandedMatch);

    const timer = setInterval(() => {
      loadScorecard(expandedMatch);
    }, 5000);

    return () => clearInterval(timer);
  }, [expandedMatch, loadScorecard]);

  // FILTERS
  const liveCount = matches.filter((match) => match.is_live).length;

  const filteredMatches = matches.filter((match) => {
    if (filter === "live") return match.is_live;

    if (filter === "upcoming") {
      return !match.is_live && match.status === "upcoming";
    }

    if (filter === "completed") {
      return match.status === "completed";
    }

    return true;
  });

  function formatStatus(match) {
    if (match.is_live) return "LIVE";
    return (match.status || "upcoming").toUpperCase();
  }

  // PREDICTION UI
  function renderPrediction(match) {
    const prediction = predictions[match.id];

    const predictionOpen =
      match.status === "upcoming" &&
      !match.is_live &&
      prediction?.prediction_open !== false;

    const totalVotes = Number(prediction?.total_votes || 0);
    const team1Votes = Number(prediction?.team1_votes || 0);
    const team2Votes = Number(prediction?.team2_votes || 0);

    const team1Percentage = Number(
      prediction?.team1_percentage || 0
    );

    const team2Percentage = Number(
      prediction?.team2_percentage || 0
    );

    const submitted = Boolean(myPredictions[match.id]);
    const isPredicting = Boolean(predicting[match.id]);

    return (
      <div className="prediction-panel">
        <div className="prediction-heading">
          <span>🏆 MATCH WINNER PREDICTION</span>
          <span className="prediction-votes">
            {totalVotes} VOTES
          </span>
        </div>

        {predictionOpen ? (
          <>
            <p className="prediction-description">
              Who do you think will win this match?
            </p>

            <div className="prediction-options">
              <button
                type="button"
                disabled={!user || submitted || isPredicting}
                className="prediction-option"
                onClick={() => submitPrediction(match, match.team1)}
              >
                <span>{match.team1}</span>
                <strong>
                  {isPredicting
                    ? "Submitting..."
                    : submitted
                    ? "Voted"
                    : "Vote"}
                </strong>
              </button>

              <button
                type="button"
                disabled={!user || submitted || isPredicting}
                className="prediction-option"
                onClick={() => submitPrediction(match, match.team2)}
              >
                <span>{match.team2}</span>
                <strong>
                  {isPredicting
                    ? "Submitting..."
                    : submitted
                    ? "Voted"
                    : "Vote"}
                </strong>
              </button>
            </div>

            {!user && (
              <p className="prediction-note">
                Please login to submit your prediction.
              </p>
            )}

            {submitted && (
              <p className="prediction-note">
                Your prediction has been submitted:{" "}
                <strong>{myPredictions[match.id]}</strong>
              </p>
            )}
          </>
        ) : (
          <p className="prediction-closed">
            🔒 Predictions are closed for this match.
          </p>
        )}

        <div className="prediction-results">
          <div className="prediction-result-heading">
            <span>LIVE VOTING RESULTS</span>
            <strong>{totalVotes} total votes</strong>
          </div>

          <div className="prediction-team-result">
            <div className="prediction-result-label">
              <span>{match.team1}</span>
              <strong>{team1Percentage}%</strong>
            </div>

            <div className="prediction-progress">
              <div
                className="prediction-progress-fill"
                style={{
                  width: `${Math.min(team1Percentage, 100)}%`,
                }}
              ></div>
            </div>

            <small>{team1Votes} votes</small>
          </div>

          <div className="prediction-team-result">
            <div className="prediction-result-label">
              <span>{match.team2}</span>
              <strong>{team2Percentage}%</strong>
            </div>

            <div className="prediction-progress">
              <div
                className="prediction-progress-fill"
                style={{
                  width: `${Math.min(team2Percentage, 100)}%`,
                }}
              ></div>
            </div>

            <small>{team2Votes} votes</small>
          </div>

          {totalVotes === 0 && (
            <p className="prediction-note">
              Be the first to predict the winner!
            </p>
          )}
        </div>
      </div>
    );
  }

  // ADMIN DASHBOARD UI
  function renderAdminDashboard() {
    return (
      <section className="matches-section" id="admin-dashboard">
        <div className="section-heading">
          <div>
            <p className="section-kicker">ADMIN CONTROL CENTRE</p>
            <h2>
              Admin <span>Dashboard</span>
            </h2>
            <p className="section-description">
              Manage matches and monitor your cricket platform.
            </p>
          </div>

          <button
            className="nav-button"
            onClick={() => setShowAdmin(false)}
          >
            Close Dashboard
          </button>
        </div>

        {adminLoading ? (
          <div className="empty-state">
            <div className="loading-spinner"></div>
            <h3>Loading Admin Dashboard...</h3>
          </div>
        ) : (
          <>
            <div className="stats-strip">
              <div className="stat-item">
                <span className="stat-icon">🏆</span>
                <div>
                  <strong>{adminStats?.total_matches ?? matches.length}</strong>
                  <span>Total Matches</span>
                </div>
              </div>

              <div className="stat-item">
                <span className="stat-icon live-stat-icon">●</span>
                <div>
                  <strong>{adminStats?.live_matches ?? liveCount}</strong>
                  <span>Live Matches</span>
                </div>
              </div>

              <div className="stat-item">
                <span className="stat-icon">📅</span>
                <div>
                  <strong>{adminStats?.upcoming_matches ?? 0}</strong>
                  <span>Upcoming Matches</span>
                </div>
              </div>

              <div className="stat-item">
                <span className="stat-icon">✅</span>
                <div>
                  <strong>{adminStats?.completed_matches ?? 0}</strong>
                  <span>Completed Matches</span>
                </div>
              </div>

              <div className="stat-item">
                <span className="stat-icon">👥</span>
                <div>
                  <strong>{adminStats?.total_users ?? 0}</strong>
                  <span>Total Users</span>
                </div>
              </div>

              <div className="stat-item">
                <span className="stat-icon">🏏</span>
                <div>
                  <strong>{adminStats?.total_runs ?? 0}</strong>
                  <span>Total Runs</span>
                </div>
              </div>
            </div>

            <div className="filter-bar">
              <button
                className="nav-button"
                onClick={() => {
                  resetMatchForm();
                  setShowMatchForm(true);
                }}
              >
                + Create New Match
              </button>

              <button
                className="refresh-button"
                onClick={loadAdminDashboard}
              >
                ↻ Refresh Stats
              </button>
            </div>

            {showMatchForm && (
              <div
                className="login-box"
                style={{ margin: "25px auto", maxWidth: "600px" }}
              >
                <h2>
                  {editingMatch ? "Edit Match" : "Create New Match"}
                </h2>

                <form onSubmit={handleSaveMatch}>
                  <label>Team 1</label>
                  <input
                    type="text"
                    placeholder="Enter Team 1 name"
                    value={team1}
                    onChange={(e) => setTeam1(e.target.value)}
                    required
                  />

                  <label>Team 2</label>
                  <input
                    type="text"
                    placeholder="Enter Team 2 name"
                    value={team2}
                    onChange={(e) => setTeam2(e.target.value)}
                    required
                  />

                  <label>Venue</label>
                  <input
                    type="text"
                    placeholder="Enter stadium / venue"
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                    required
                  />

                  <button type="submit" disabled={savingMatch}>
                    {savingMatch
                      ? "Saving..."
                      : editingMatch
                      ? "Update Match"
                      : "Create Match"}
                  </button>

                  <button
                    type="button"
                    className="refresh-button"
                    style={{ marginTop: "10px" }}
                    onClick={resetMatchForm}
                  >
                    Cancel
                  </button>
                </form>
              </div>
            )}

            <div className="section-heading" style={{ marginTop: "35px" }}>
              <div>
                <p className="section-kicker">MATCH MANAGEMENT</p>
                <h2>
                  Manage <span>Matches</span>
                </h2>
              </div>
            </div>

            <div className="match-grid">
              {matches.length === 0 ? (
                <div className="empty-state">
                  <h3>No matches available</h3>
                  <p>Create your first match.</p>
                </div>
              ) : (
                matches.map((match) => (
                  <article className="match-card" key={match.id}>
                    <div className="match-card-top">
                      <span
                        className={`status-badge ${
                          match.is_live ? "status-live" : ""
                        }`}
                      >
                        {formatStatus(match)}
                      </span>

                      <span className="match-id">MATCH #{match.id}</span>
                    </div>

                    <div className="match-title">
                      <span>ADMIN MATCH MANAGEMENT</span>
                      <h3>
                        {match.team1} <span>VS</span> {match.team2}
                      </h3>
                    </div>

                    <div className="match-info">
                      <span>📍 {match.venue}</span>
                    </div>

                    <div
                      className="scoring-buttons"
                      style={{ flexWrap: "wrap", marginTop: "18px" }}
                    >
                      {match.status === "upcoming" && (
                        <button onClick={() => startMatch(match.id)}>
                          ▶ Start
                        </button>
                      )}

                      {match.status !== "completed" && (
                        <button onClick={() => openEditMatch(match)}>
                          ✏️ Edit
                        </button>
                      )}

                      {match.status !== "completed" && (
                        <button onClick={() => finishMatch(match.id)}>
                          ✓ Finish
                        </button>
                      )}

                      <button
                        onClick={() => deleteMatch(match.id)}
                        style={{ background: "#b91c1c" }}
                      >
                        🗑 Delete
                      </button>
                    </div>
                  </article>
                ))
              )}
            </div>

            <p className="scorecard-updated">
              Dashboard data is loaded from the backend.
            </p>
          </>
        )}
      </section>
    );
  }

  // MAIN UI
  return (
    <div className="app" id="home">
      <header className="navbar">
        <a className="brand" href="#home">
          <span className="brand-icon">🏏</span>
          <span>
            KRIKBUZZ<span className="brand-highlight"> LIVE</span>
          </span>
        </a>

        <nav className="nav-links">
          <a href="#home">Home</a>
          <a href="#matches">Matches</a>
          <a href="#about">About</a>

          {isAdmin && (
            <button
              className="nav-button"
              onClick={() => {
                setShowAdmin(true);
                setTimeout(() => {
                  document.getElementById("admin-dashboard")?.scrollIntoView({
                    behavior: "smooth",
                  });
                }, 100);
              }}
            >
              Admin Dashboard
            </button>
          )}

          {user ? (
            <div className="user-area">
              <span className="user-name">
                {user.name || user.email}
                {isAdmin ? " (Admin)" : ""}
              </span>

              <button
                className="nav-button logout-button"
                onClick={handleLogout}
              >
                Logout
              </button>
            </div>
          ) : (
            <button
              className="nav-button"
              onClick={() => {
                setMessage("");
                setShowLogin(true);
              }}
            >
              Login
            </button>
          )}
        </nav>
      </header>

      <main>
        {/* HERO */}
        <section className="hero">
          <div className="hero-content">
            <div className="hero-label">
              <span className="pulse-dot"></span>
              YOUR HOME FOR LIVE CRICKET
            </div>

            <h1>
              THE GAME.
              <br />
              <span>THE PASSION.</span>
              <br />
              THE LIVE ACTION.
            </h1>

            <p className="hero-description">
              Follow every run, every wicket and every moment.
              Experience cricket updates in real time.
            </p>

            <div className="hero-actions">
              <a href="#matches" className="primary-button">
                Explore Matches <span>→</span>
              </a>

              <div className="live-summary">
                <span className="pulse-dot"></span>
                <strong>{liveCount}</strong> Live Matches
              </div>
            </div>

            {user && (
              <p className="welcome-message">
                Welcome back, {user.name || user.email}!
              </p>
            )}
          </div>

          <div className="hero-side">
            <div className="stadium-card">
              <div className="stadium-ball">🏏</div>
              <p className="stadium-small">CRICKET NEVER STOPS</p>
              <h2>
                LIVE THE
                <br />
                GAME.
              </h2>
              <div className="stadium-line"></div>
              <p className="stadium-bottom">EVERY BALL COUNTS.</p>
            </div>
          </div>

          <div className="hero-bottom-text">
            KRIKBUZZ LIVE • MATCH CENTRE
          </div>
        </section>

        {/* MAIN STATS */}
        <section className="stats-strip">
          <div className="stat-item">
            <span className="stat-icon">🏆</span>
            <div>
              <strong>{matches.length}</strong>
              <span>Total Matches</span>
            </div>
          </div>

          <div className="stat-item">
            <span className="stat-icon live-stat-icon">●</span>
            <div>
              <strong>{liveCount}</strong>
              <span>Live Now</span>
            </div>
          </div>

          <div className="stat-item">
            <span className="stat-icon">⚡</span>
            <div>
              <strong>LIVE</strong>
              <span>Real-Time Updates</span>
            </div>
          </div>
        </section>

        {/* ADMIN DASHBOARD */}
        {isAdmin && showAdmin && renderAdminDashboard()}

        {/* MATCH CENTRE */}
        <section className="matches-section" id="matches">
          <div className="section-heading">
            <div>
              <p className="section-kicker">THE ACTION STARTS HERE</p>
              <h2>
                Match <span>Centre</span>
              </h2>
              <p className="section-description">
                All the latest scores, match details and ball-by-ball action.
              </p>
            </div>

            <div className="live-count-badge">
              <span className="pulse-dot"></span>
              {liveCount} LIVE
            </div>
          </div>

          {/* FILTERS */}
          <div className="filter-bar">
            {[
              ["all", "All Matches"],
              ["live", "● Live"],
              ["upcoming", "Upcoming"],
              ["completed", "Completed"],
            ].map(([value, label]) => (
              <button
                key={value}
                className={`filter-button ${
                  filter === value ? "active" : ""
                }`}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}

            <button className="refresh-button" onClick={loadMatches}>
              ↻ Refresh
            </button>
          </div>

          {loading ? (
            <div className="empty-state">
              <div className="loading-spinner"></div>
              <h3>Loading matches...</h3>
              <p>Getting the latest cricket action.</p>
            </div>
          ) : filteredMatches.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">🏏</div>
              <h3>No matches found</h3>
              <p>There are no matches in this category right now.</p>
            </div>
          ) : (
            <div className="match-grid">
              {filteredMatches.map((match) => {
                const matchBalls = balls[match.id] || [];
                const latestBalls = [...matchBalls].reverse();
                const scorecard = scorecards[match.id];
                const currentInnings = Number(match.current_innings || 1);

                const battingPlayers = scorecard?.batting || [];
                const bowlingPlayers = scorecard?.bowling || [];

                const topScorer = [...battingPlayers].sort(
                  (a, b) =>
                    Number(b.runs || 0) - Number(a.runs || 0)
                )[0];

                const bestBowler = [...bowlingPlayers].sort(
                  (a, b) =>
                    Number(b.wickets || 0) - Number(a.wickets || 0)
                )[0];

                const highestStrikeRate = [...battingPlayers].sort(
                  (a, b) =>
                    Number(b.strike_rate || 0) -
                    Number(a.strike_rate || 0)
                )[0];

                const matchSummary =
                  match.status === "completed"
                    ? getMatchResult(match)
                    : match.is_live
                    ? `Innings ${currentInnings} is in progress.`
                    : "Match is waiting to start.";

                return (
                  <article className="match-card" key={match.id}>
                    <div className="match-card-top">
                      <span
                        className={`status-badge ${
                          match.is_live ? "status-live" : ""
                        }`}
                      >
                        {match.is_live && <span className="pulse-dot"></span>}
                        {formatStatus(match)}
                      </span>

                      <span className="match-id">MATCH #{match.id}</span>
                    </div>

                    <div className="match-title">
                      <span>CRICKET MATCH</span>
                      <h3>
                        {match.team1} <span>VS</span> {match.team2}
                      </h3>
                    </div>

                    {/* SCOREBOARD */}
                    <div className="scoreboard">
                      <div className="team-score">
                        <div className="team-heading">
                          <span className="team-symbol">
                            {match.team1?.charAt(0) || "T"}
                          </span>
                          <span className="team-name">{match.team1}</span>
                        </div>

                        <strong className="team-runs">
                          {match.team1_runs ?? 0}/{match.team1_wickets ?? 0}
                        </strong>

                        <div className="team-meta">
                          <span>
                            Overs <b>{match.team1_overs ?? "0.0"}</b>
                          </span>
                          <span>
                            RR{" "}
                            <b>
                              {Number(match.team1_run_rate || 0).toFixed(2)}
                            </b>
                          </span>
                        </div>
                      </div>

                      <div className="versus-divider">
                        <span>VS</span>
                      </div>

                      <div className="team-score">
                        <div className="team-heading">
                          <span className="team-symbol">
                            {match.team2?.charAt(0) || "T"}
                          </span>
                          <span className="team-name">{match.team2}</span>
                        </div>

                        <strong className="team-runs">
                          {match.team2_runs ?? 0}/{match.team2_wickets ?? 0}
                        </strong>

                        <div className="team-meta">
                          <span>
                            Overs <b>{match.team2_overs ?? "0.0"}</b>
                          </span>
                          <span>
                            RR{" "}
                            <b>
                              {Number(match.team2_run_rate || 0).toFixed(2)}
                            </b>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* MATCH WINNER PREDICTION */}
                    {renderPrediction(match)}

                    {/* LIVE MATCH STATISTICS */}
                    {scorecard && (
                      <div className="live-statistics">
                        <div className="live-statistics-heading">
                          ⚡ LIVE MATCH STATISTICS
                        </div>

                        <div className="live-statistics-grid">
                          <div className="live-stat-box">
                            <span>CRR</span>
                            <strong>{scorecard.crr ?? "0.00"}</strong>
                            <small>Current Run Rate</small>
                          </div>

                          <div className="live-stat-box">
                            <span>RRR</span>
                            <strong>{scorecard.rrr ?? "—"}</strong>
                            <small>Required Run Rate</small>
                          </div>

                          <div className="live-stat-box">
                            <span>PARTNERSHIP</span>
                            <strong>
                              {scorecard.partnership?.runs ?? 0}
                            </strong>
                            <small>
                              Runs / {scorecard.partnership?.balls ?? 0} Balls
                            </small>
                          </div>
                        </div>

                        {scorecard.target !== null &&
                          scorecard.target !== undefined && (
                            <div className="live-target-info">
                              <div>
                                <span>Target</span>
                                <strong>{scorecard.target}</strong>
                              </div>

                              <div>
                                <span>Runs Required</span>
                                <strong>
                                  {Math.max(
                                    Number(scorecard.runs_required || 0),
                                    0
                                  )}
                                </strong>
                              </div>

                              <div>
                                <span>Balls Remaining</span>
                                <strong>
                                  {scorecard.balls_remaining ?? 0}
                                </strong>
                              </div>
                            </div>
                          )}
                      </div>
                    )}

                    {/* PLAYER PERFORMANCE */}
                    {scorecard && (
                      <div className="player-insights">
                        <div className="insights-heading">
                          🏆 PLAYER PERFORMANCE
                        </div>

                        <div className="insights-grid">
                          <div className="insight-card">
                            <span>🏏 TOP SCORER</span>
                            <strong>{topScorer?.batsman || "—"}</strong>
                            <p>
                              {topScorer
                                ? `${topScorer.runs} Runs`
                                : "No data"}
                            </p>
                          </div>

                          <div className="insight-card">
                            <span>⚡ BEST BOWLER</span>
                            <strong>{bestBowler?.bowler || "—"}</strong>
                            <p>
                              {bestBowler
                                ? `${bestBowler.wickets} Wickets`
                                : "No data"}
                            </p>
                          </div>

                          <div className="insight-card">
                            <span>🔥 HIGHEST STRIKE RATE</span>
                            <strong>
                              {highestStrikeRate?.batsman || "—"}
                            </strong>
                            <p>
                              {highestStrikeRate
                                ? `${highestStrikeRate.strike_rate} SR`
                                : "No data"}
                            </p>
                          </div>
                        </div>

                        <div className="match-summary">
                          <span>📊 MATCH SUMMARY</span>
                          <p>{matchSummary}</p>
                        </div>
                      </div>
                    )}

                    {/* MATCH RESULT */}
                    {match.status === "completed" && (
                      <div className="match-result">
                        🏆 {getMatchResult(match)}
                      </div>
                    )}

                    <div className="match-info">
                      <span>📍 {match.venue}</span>
                      <span>Innings {currentInnings}</span>
                    </div>

                    {/* LIVE SCORING */}
                    {isAdmin && match.status !== "completed" && (
                      <div className="scoring-panel">
                        <h3>
                          🏏 LIVE SCORING - INNINGS {currentInnings}
                        </h3>

                        {currentInnings === 2 && (
                          <p className="scorecard-updated">
                            {match.team2} batting. Enter the batting players below.
                          </p>
                        )}

                        <div className="scoring-inputs">
                          <input
                            type="text"
                            placeholder="Striker Name"
                            value={batsman}
                            onChange={(e) => setBatsman(e.target.value)}
                          />

                          <input
                            type="text"
                            placeholder="Non-Striker Name"
                            value={nonStriker}
                            onChange={(e) => setNonStriker(e.target.value)}
                          />

                          <input
                            type="text"
                            placeholder="Bowler Name"
                            value={bowler}
                            onChange={(e) => setBowler(e.target.value)}
                          />

                          <input
                            type="text"
                            placeholder="New Batsman (for wicket)"
                            value={newBatsman}
                            onChange={(e) => setNewBatsman(e.target.value)}
                          />
                        </div>

                        <p className="scoring-label">ADD RUNS</p>

                        <div className="scoring-buttons">
                          {[0, 1, 2, 3, 4, 6].map((run) => (
                            <button
                              key={run}
                              type="button"
                              disabled={scoring}
                              onClick={() => addBall(match, "normal", run)}
                            >
                              {run}
                            </button>
                          ))}
                        </div>

                        <p className="scoring-label">EXTRAS & WICKET</p>

                        <div className="scoring-buttons extra-buttons">
                          <button
                            type="button"
                            disabled={scoring}
                            onClick={() => addBall(match, "wide")}
                          >
                            Wide
                          </button>

                          <button
                            type="button"
                            disabled={scoring}
                            onClick={() => addBall(match, "no_ball")}
                          >
                            No Ball
                          </button>

                          <button
                            type="button"
                            disabled={scoring}
                            onClick={() => addBall(match, "wicket")}
                          >
                            {scoring ? "Please wait..." : "Wicket"}
                          </button>
                        </div>

                        <p className="scorecard-updated">
                          New batsman is required for wickets 1–9 only.
                        </p>
                      </div>
                    )}

                    {/* SCORECARD BUTTON */}
                    <button
                      className="scorecard-toggle"
                      onClick={() => toggleScorecard(match.id)}
                    >
                      {expandedMatch === match.id
                        ? "Hide Full Scorecard ↑"
                        : "View Full Scorecard ↓"}
                    </button>

                    {/* FULL SCORECARD */}
                    {expandedMatch === match.id && (
                      <div className="advanced-scorecard">
                        {loadingScorecard && !scorecard ? (
                          <p className="scorecard-loading">
                            Loading scorecard...
                          </p>
                        ) : scorecard ? (
                          <>
                            <div className="scorecard-title">
                              <div>
                                <span>INNINGS {scorecard.innings}</span>
                                <h3>{scorecard.batting_team}</h3>
                              </div>

                              <strong>
                                {scorecard.score?.runs ?? 0}/
                                {scorecard.score?.wickets ?? 0}
                              </strong>
                            </div>

                            <div className="scorecard-stats">
                              <div>
                                <span>OVERS</span>
                                <strong>
                                  {scorecard.score?.overs ?? "0.0"}
                                </strong>
                              </div>

                              <div>
                                <span>CRR</span>
                                <strong>{scorecard.crr ?? "0.00"}</strong>
                              </div>

                              <div>
                                <span>RRR</span>
                                <strong>{scorecard.rrr ?? "—"}</strong>
                              </div>
                            </div>

                            {scorecard.target !== null &&
                              scorecard.target !== undefined && (
                                <div className="target-info">
                                  Target: {scorecard.target} | Runs required:{" "}
                                  {Math.max(scorecard.runs_required || 0, 0)}
                                  {" | "}Balls remaining:{" "}
                                  {scorecard.balls_remaining}
                                </div>
                              )}

                            <div className="partnership-card">
                              <span>🏏 CURRENT BATSMEN</span>
                              <p>
                                ⭐ Striker:{" "}
                                <strong>
                                  {scorecard.striker || "Not selected"}
                                </strong>
                              </p>
                              <p>
                                Non-Striker:{" "}
                                <strong>
                                  {scorecard.non_striker || "Not selected"}
                                </strong>
                              </p>
                            </div>

                            {/* BATTING */}
                            <div className="scorecard-table-section">
                              <h4>🏏 BATTING</h4>

                              <div className="scorecard-table-wrap">
                                <table className="scorecard-table">
                                  <thead>
                                    <tr>
                                      <th>Batter</th>
                                      <th>R</th>
                                      <th>B</th>
                                      <th>4s</th>
                                      <th>6s</th>
                                      <th>SR</th>
                                    </tr>
                                  </thead>

                                  <tbody>
                                    {(scorecard.batting || []).map(
                                      (player, index) => (
                                        <tr key={index}>
                                          <td>{player.batsman}</td>
                                          <td>{player.runs}</td>
                                          <td>{player.balls}</td>
                                          <td>{player.fours}</td>
                                          <td>{player.sixes}</td>
                                          <td>{player.strike_rate}</td>
                                        </tr>
                                      )
                                    )}
                                  </tbody>
                                </table>
                              </div>
                            </div>

                            {/* BOWLING */}
                            <div className="scorecard-table-section">
                              <h4>⚡ BOWLING</h4>

                              <div className="scorecard-table-wrap">
                                <table className="scorecard-table">
                                  <thead>
                                    <tr>
                                      <th>Bowler</th>
                                      <th>O</th>
                                      <th>R</th>
                                      <th>W</th>
                                      <th>Eco</th>
                                    </tr>
                                  </thead>

                                  <tbody>
                                    {(scorecard.bowling || []).map(
                                      (player, index) => (
                                        <tr key={index}>
                                          <td>{player.bowler}</td>
                                          <td>{player.overs}</td>
                                          <td>{player.runs_conceded}</td>
                                          <td>{player.wickets}</td>
                                          <td>{player.economy}</td>
                                        </tr>
                                      )
                                    )}
                                  </tbody>
                                </table>
                              </div>
                            </div>

                            <div className="partnership-card">
                              <span>CURRENT PARTNERSHIP</span>
                              <strong>
                                {scorecard.partnership?.runs ?? 0} Runs
                              </strong>
                              <p>
                                {scorecard.partnership?.balls ?? 0} Balls
                              </p>
                            </div>

                            <p className="scorecard-updated">
                              Auto-updates every 5 seconds
                            </p>
                          </>
                        ) : (
                          <p className="scorecard-loading">
                            Scorecard not available.
                          </p>
                        )}
                      </div>
                    )}

                    {/* COMMENTARY */}
                    <div className="commentary-section">
                      <div className="commentary-heading">
                        <h4>Ball-by-Ball Commentary</h4>
                        <span>{matchBalls.length} BALLS</span>
                      </div>

                      {latestBalls.length === 0 ? (
                        <div className="no-commentary">
                          <span>🏏</span>
                          <p>Waiting for the first ball...</p>
                        </div>
                      ) : (
                        <div className="commentary-list">
                          {latestBalls.slice(0, 8).map((ball) => {
                            const total =
                              Number(ball.runs || 0) +
                              Number(ball.extras || 0);

                            return (
                              <div className="ball-card" key={ball.seq}>
                                <div className="ball-card-top">
                                  <span className="ball-over">
                                    {ball.over_number}.{ball.ball_number}
                                  </span>

                                  <span
                                    className={`ball-result ${
                                      ball.wickets > 0
                                        ? "result-wicket"
                                        : ["wide", "no_ball"].includes(
                                            ball.ball_type
                                          )
                                        ? "result-extra"
                                        : ball.runs === 4 || ball.runs === 6
                                        ? "result-boundary"
                                        : ""
                                    }`}
                                  >
                                    {ball.wickets > 0
                                      ? "WICKET"
                                      : ball.ball_type === "wide"
                                      ? "WIDE"
                                      : ball.ball_type === "no_ball"
                                      ? "NO BALL"
                                      : `${total} RUN${total === 1 ? "" : "S"}`}
                                  </span>
                                </div>

                                <p className="ball-players">
                                  {ball.batsman || "Batsman"} •{" "}
                                  {ball.bowler || "Bowler"}
                                </p>

                                <p className="commentary-text">
                                  {ball.commentary || "Ball update received."}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* ABOUT */}
        <section className="about-section" id="about">
          <p className="section-kicker">BUILT FOR CRICKET FANS</p>
          <h2>
            Cricket is more than <span>a game.</span>
          </h2>
          <p>
            Krikbuzz Live brings you closer to the action with live scores,
            match updates and ball-by-ball commentary.
          </p>
        </section>
      </main>

      {/* LOGIN POPUP */}
      {showLogin && (
        <div
          className="login-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowLogin(false);
            }
          }}
        >
          <div className="login-box">
            <button
              className="close-btn"
              onClick={() => setShowLogin(false)}
              aria-label="Close login"
            >
              ×
            </button>

            <div className="login-logo">🏏</div>
            <p className="login-kicker">WELCOME TO KRIKBUZZ</p>
            <h2>Welcome Back!</h2>
            <p className="login-description">
              Login to your cricket dashboard.
            </p>

            <form onSubmit={handleLogin}>
              <label>Email Address</label>
              <input
                type="email"
                placeholder="Enter your email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />

              <label>Password</label>
              <input
                type="password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />

              <button type="submit">Login to Account →</button>
            </form>

            {message && <p className="message">{message}</p>}
          </div>
        </div>
      )}

      {message && !showLogin && (
        <div className="message" role="status">
          {message}
        </div>
      )}

      {/* FOOTER */}
      <footer className="footer">
        <a className="footer-brand" href="#home">
          🏏 KRIKBUZZ <span>LIVE</span>
        </a>

        <p>Every Ball. Every Moment. Every Fan.</p>

        <span>© 2026 Krikbuzz Live. Made for Cricket Fans.</span>
      </footer>
    </div>
  );
}

export default App;