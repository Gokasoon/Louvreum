/* ==========================================================================
   Louvreum — Client Supabase (Comptes, synchro streaks & Classement du jour)
   ========================================================================== */

(() => {
  "use strict";

  const SUPABASE_URL = "https://iprvnhqmknhphhcesepp.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_A7ulK7IylVlBToaZQzXEXQ_6952nLSd";
  const PROD_REDIRECT_URL = "https://louvreum.netlify.app/";

  const PROFILE_COLS =
    "id, username, current_streak, best_streak, best_score, games_played, last_daily_key, avatar_color, avatar_icon, bio";

  const state = {
    client: null,
    user: null,
    profile: null,
    isAdmin: false,
    followingIds: new Set(),
    followingProfiles: [],
    recoveryMode: false,
    listeners: new Set(),
  };

  function getRedirectUrl() {
    if (window.location.protocol === "http:" || window.location.protocol === "https:") {
      return window.location.origin + window.location.pathname;
    }
    return PROD_REDIRECT_URL;
  }

  function notify() {
    const snapshot = {
      user: state.user,
      profile: state.profile,
      isAdmin: state.isAdmin,
      followingCount: state.followingIds.size,
      recoveryMode: state.recoveryMode,
      ready: Boolean(state.client),
    };
    state.listeners.forEach((fn) => {
      try { fn(snapshot); } catch (err) { console.error(err); }
    });
  }

  function friendlyError(err) {
    if (!err) return "Une erreur est survenue.";
    const msg = String(err.message || err.error_description || err);
    if (err.code === "23505" || msg.includes("idx_profiles_username_lower")) {
      return "Ce pseudo est déjà pris, essayez-en un autre.";
    }
    if (msg.includes("Invalid login credentials")) {
      return "Email ou mot de passe incorrect.";
    }
    if (msg.includes("Email not confirmed")) {
      return "Confirmez d'abord votre adresse email via le lien reçu.";
    }
    if (msg.includes("User already registered")) {
      return "Un compte existe déjà avec cet email. Connectez-vous ou utilisez le lien magique.";
    }
    if (msg.includes("Password should be at least")) {
      return "Le mot de passe doit contenir au moins 6 caractères.";
    }
    if (msg.includes("rate limit") || msg.includes("over_email_send_rate_limit")) {
      return "Trop d'envois d'emails récents — utilisez l'onglet Mot de passe pour vous connecter immédiatement.";
    }
    if (msg.includes("profiles_username_length")) {
      return "Le pseudo doit contenir entre 2 et 24 caractères.";
    }
    return msg;
  }

  async function refreshFollows() {
    if (!state.client || !state.user) {
      state.followingIds = new Set();
      state.followingProfiles = [];
      return [];
    }
    const { data, error } = await state.client
      .from("follows")
      .select(`following_id, created_at, profiles!follows_following_id_fkey(${PROFILE_COLS})`)
      .eq("follower_id", state.user.id)
      .order("created_at", { ascending: false });
    if (error) {
      console.warn("Supabase follows fetch error:", error);
      return state.followingProfiles;
    }
    const list = (data || [])
      .map((r) => r.profiles)
      .filter(Boolean);
    state.followingIds = new Set(list.map((p) => p.id));
    state.followingProfiles = list;
    return list;
  }

  async function refreshProfile() {
    if (!state.client || !state.user) {
      state.profile = null;
      state.isAdmin = false;
      state.followingIds = new Set();
      state.followingProfiles = [];
      return null;
    }
    const [profRes, adminRes] = await Promise.all([
      state.client
        .from("profiles")
        .select(PROFILE_COLS)
        .eq("id", state.user.id)
        .maybeSingle(),
      state.client
        .from("app_admins")
        .select("user_id")
        .eq("user_id", state.user.id)
        .maybeSingle(),
    ]);
    if (profRes.error) {
      console.warn("Supabase profile fetch error:", profRes.error);
    } else {
      state.profile = profRes.data || null;
    }
    state.isAdmin = Boolean(!adminRes.error && adminRes.data && adminRes.data.user_id);
    if (state.profile) {
      await refreshFollows();
    } else {
      state.followingIds = new Set();
      state.followingProfiles = [];
    }
    return state.profile;
  }

  async function init() {
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      notify();
      return;
    }
    state.client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });

    const { data: sessionData } = await state.client.auth.getSession();
    state.user = sessionData?.session?.user || null;
    if (state.user) {
      await refreshProfile();
    }
    notify();

    state.client.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        state.recoveryMode = true;
      } else if (event === "SIGNED_OUT") {
        state.recoveryMode = false;
      }
      state.user = session?.user || null;
      if (state.user) {
        // Defer DB fetch outside auth callback to avoid lock contention
        setTimeout(async () => {
          await refreshProfile();
          notify();
        }, 0);
      } else {
        state.profile = null;
        state.isAdmin = false;
        state.followingIds = new Set();
        state.followingProfiles = [];
        notify();
      }
    });
  }

  async function sendMagicLink(email) {
    if (!state.client) throw new Error("Service indisponible hors connexion.");
    const { error } = await state.client.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: getRedirectUrl() },
    });
    if (error) throw new Error(friendlyError(error));
  }

  async function sendPasswordReset(email) {
    if (!state.client) throw new Error("Service indisponible hors connexion.");
    const { error } = await state.client.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: getRedirectUrl(),
    });
    if (error) throw new Error(friendlyError(error));
  }

  async function updatePassword(newPassword) {
    if (!state.client || !state.user) throw new Error("Session expirée. Demandez un nouveau lien.");
    if (!newPassword || newPassword.length < 6) {
      throw new Error("Le mot de passe doit contenir au moins 6 caractères.");
    }
    const { error } = await state.client.auth.updateUser({ password: newPassword });
    if (error) throw new Error(friendlyError(error));
    state.recoveryMode = false;
    notify();
  }

  async function signInPassword(email, password) {
    if (!state.client) throw new Error("Service indisponible hors connexion.");
    const { data, error } = await state.client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw new Error(friendlyError(error));
    state.user = data.user;
    await refreshProfile();
    notify();
    return state.profile;
  }

  async function signUpPassword(email, password, username) {
    if (!state.client) throw new Error("Service indisponible hors connexion.");
    const cleanName = (username || "").trim();
    if (cleanName.length < 2 || cleanName.length > 24) {
      throw new Error("Le pseudo doit contenir entre 2 et 24 caractères.");
    }
    const { data, error } = await state.client.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: getRedirectUrl(),
        data: { pending_username: cleanName },
      },
    });
    if (error) throw new Error(friendlyError(error));
    if (data.session && data.user) {
      state.user = data.user;
      let usernameError = null;
      try {
        await saveUsername(cleanName);
      } catch (e) {
        usernameError = e.message || "Ce pseudo est déjà pris, choisissez-en un autre.";
      }
      return { needsConfirmation: false, usernameError };
    }
    return { needsConfirmation: true, usernameError: null };
  }

  async function signOut() {
    if (!state.client) return;
    await state.client.auth.signOut();
    state.user = null;
    state.profile = null;
    state.isAdmin = false;
    state.followingIds = new Set();
    state.followingProfiles = [];
    notify();
  }

  async function saveUsername(rawName) {
    if (!state.client || !state.user) throw new Error("Vous devez être connecté.");
    const cleanName = (rawName || "").trim();
    if (cleanName.length < 2 || cleanName.length > 24) {
      throw new Error("Le pseudo doit contenir entre 2 et 24 caractères.");
    }
    if (state.profile) {
      const { data, error } = await state.client
        .from("profiles")
        .update({ username: cleanName, updated_at: new Date().toISOString() })
        .eq("id", state.user.id)
        .select(PROFILE_COLS)
        .single();
      if (error) throw new Error(friendlyError(error));
      state.profile = data;
    } else {
      const { data, error } = await state.client
        .from("profiles")
        .insert({ id: state.user.id, username: cleanName })
        .select(PROFILE_COLS)
        .single();
      if (error) throw new Error(friendlyError(error));
      state.profile = data;
    }
    notify();
    return state.profile;
  }

  async function updateProfileCustomization({ avatar_color, avatar_icon, bio }) {
    if (!state.client || !state.user || !state.profile) throw new Error("Vous devez être connecté.");
    const cleanColor = /^#[0-9a-fA-F]{6}$/.test(avatar_color || "") ? avatar_color : "#9c331c";
    const cleanIcon = String(avatar_icon || "").trim().slice(0, 8);
    const cleanBio = String(bio || "").trim().slice(0, 60);
    const { data, error } = await state.client
      .from("profiles")
      .update({
        avatar_color: cleanColor,
        avatar_icon: cleanIcon,
        bio: cleanBio,
        updated_at: new Date().toISOString(),
      })
      .eq("id", state.user.id)
      .select(PROFILE_COLS)
      .single();
    if (error) throw new Error(friendlyError(error));
    state.profile = data;
    notify();
    return state.profile;
  }

  async function getPublicProfile(userId) {
    if (!state.client || !userId) return null;
    const [profRes, scoresRes] = await Promise.all([
      state.client
        .from("profiles")
        .select(`${PROFILE_COLS}, created_at`)
        .eq("id", userId)
        .maybeSingle(),
      state.client
        .from("daily_scores")
        .select("day_key, total_score, geo_score, time_score, rounds")
        .eq("user_id", userId)
        .order("day_key", { ascending: false })
        .limit(200),
    ]);
    if (profRes.error || !profRes.data) return null;
    return {
      profile: profRes.data,
      scores: scoresRes.error ? [] : (scoresRes.data || []),
    };
  }

  async function searchProfiles(query) {
    if (!state.client) return [];
    const q = String(query || "").trim();
    if (q.length < 2) return [];
    const { data, error } = await state.client
      .from("profiles")
      .select(PROFILE_COLS)
      .ilike("username", `%${q}%`)
      .order("games_played", { ascending: false })
      .limit(15);
    if (error) {
      console.warn("searchProfiles error:", error);
      return [];
    }
    return data || [];
  }

  async function followUser(targetUserId) {
    if (!state.client || !state.user || !state.profile) {
      throw new Error("Connectez-vous pour suivre des joueurs.");
    }
    if (!targetUserId || targetUserId === state.user.id) return false;
    const { error } = await state.client
      .from("follows")
      .insert({ follower_id: state.user.id, following_id: targetUserId });
    if (error && error.code !== "23505") throw new Error(friendlyError(error));
    await refreshFollows();
    notify();
    return true;
  }

  async function unfollowUser(targetUserId) {
    if (!state.client || !state.user) return false;
    const { error } = await state.client
      .from("follows")
      .delete()
      .eq("follower_id", state.user.id)
      .eq("following_id", targetUserId);
    if (error) throw new Error(friendlyError(error));
    await refreshFollows();
    notify();
    return true;
  }

  async function getAnnouncement() {
    if (!state.client) return "";
    const { data, error } = await state.client
      .from("app_settings")
      .select("value")
      .eq("key", "announcement")
      .maybeSingle();
    if (error || !data) return "";
    return String(data.value || "").trim();
  }

  async function adminGetOverview(todayKey) {
    if (!state.client || !state.user) throw new Error("Accès administrateur requis.");
    const { data, error } = await state.client.rpc("admin_get_overview", { p_today: todayKey });
    if (error) throw new Error(friendlyError(error));
    return data;
  }

  async function adminDeleteScore(scoreId) {
    if (!state.client || !state.user) throw new Error("Accès administrateur requis.");
    const { error } = await state.client.rpc("admin_delete_score", { p_score_id: scoreId });
    if (error) throw new Error(friendlyError(error));
  }

  async function adminRenameUser(userId, newUsername) {
    if (!state.client || !state.user) throw new Error("Accès administrateur requis.");
    const { error } = await state.client.rpc("admin_rename_user", {
      p_user_id: userId,
      p_new_username: newUsername,
    });
    if (error) throw new Error(friendlyError(error));
  }

  async function adminSetAnnouncement(message) {
    if (!state.client || !state.user) throw new Error("Accès administrateur requis.");
    const { error } = await state.client.rpc("admin_set_announcement", { p_message: message });
    if (error) throw new Error(friendlyError(error));
  }

  async function getMyDailyScore(dayKey) {
    if (!state.client || !state.user) return null;
    const { data, error } = await state.client
      .from("daily_scores")
      .select("day_key, total_score, geo_score, time_score, rounds, created_at")
      .eq("user_id", state.user.id)
      .eq("day_key", dayKey)
      .maybeSingle();
    if (error) {
      console.warn("getMyDailyScore error:", error);
      return null;
    }
    return data || null;
  }

  async function getMyHistory(limit = 500) {
    if (!state.client || !state.user) return [];
    let query = state.client
      .from("daily_scores")
      .select("day_key, total_score, geo_score, time_score, rounds")
      .eq("user_id", state.user.id)
      .order("day_key", { ascending: false });
    if (limit > 0) query = query.limit(limit);
    const { data, error } = await query;
    if (error) {
      console.warn("getMyHistory error:", error);
      return [];
    }
    return data || [];
  }

  async function submitDailyScore({ dayKey, totalScore, geoScore, timeScore, rounds }) {
    if (!state.client || !state.user || !state.profile) {
      return { saved: false, reason: "no_profile" };
    }
    const { error } = await state.client.from("daily_scores").insert({
      user_id: state.user.id,
      day_key: dayKey,
      total_score: Math.max(0, Math.min(50000, Math.round(totalScore))),
      geo_score: Math.max(0, Math.min(25000, Math.round(geoScore))),
      time_score: Math.max(0, Math.min(25000, Math.round(timeScore))),
      rounds: rounds || [],
    });
    if (error) {
      if (error.code === "23505") {
        // Already submitted today's official score
        await refreshProfile();
        notify();
        return { saved: false, reason: "already_submitted" };
      }
      console.warn("submitDailyScore error:", error);
      return { saved: false, reason: "error", message: friendlyError(error) };
    }
    await refreshProfile();
    notify();
    return { saved: true };
  }

  async function getDailyLeaderboard(dayKey) {
    if (!state.client) return null;
    const { data, error } = await state.client
      .from("daily_scores")
      .select("user_id, total_score, geo_score, time_score, created_at, profiles(username, current_streak, avatar_color, avatar_icon, bio)")
      .eq("day_key", dayKey)
      .order("total_score", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(200);

    if (error) {
      console.warn("getDailyLeaderboard error:", error);
      return null;
    }

    const rows = (data || []).map((r, idx) => ({
      rank: idx + 1,
      userId: r.user_id,
      username: r.profiles?.username || "Joueur",
      streak: r.profiles?.current_streak || 0,
      avatarColor: r.profiles?.avatar_color || "#9c331c",
      avatarIcon: r.profiles?.avatar_icon || "",
      bio: r.profiles?.bio || "",
      total: r.total_score,
      geo: r.geo_score,
      time: r.time_score,
      isMe: Boolean(state.user && r.user_id === state.user.id),
      isFriend: Boolean(state.followingIds.has(r.user_id)),
    }));

    const scores = rows.map((r) => r.total);
    const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;
    const myRow = rows.find((r) => r.isMe) || null;

    return {
      dayKey,
      totalPlayers: rows.length,
      avg,
      scores,
      allRows: rows,
      top: rows.slice(0, 30),
      myRow,
    };
  }

  async function exportMyData() {
    if (!state.client || !state.user) throw new Error("Vous devez être connecté.");
    const [profRes, scoresRes, followsRes] = await Promise.all([
      state.client
        .from("profiles")
        .select(`${PROFILE_COLS}, created_at, updated_at`)
        .eq("id", state.user.id)
        .maybeSingle(),
      state.client
        .from("daily_scores")
        .select("day_key, total_score, geo_score, time_score, rounds, created_at")
        .eq("user_id", state.user.id)
        .order("day_key", { ascending: false }),
      state.client
        .from("follows")
        .select("following_id, created_at")
        .eq("follower_id", state.user.id),
    ]);
    if (profRes.error) throw new Error(friendlyError(profRes.error));
    if (scoresRes.error) throw new Error(friendlyError(scoresRes.error));
    return {
      exported_at: new Date().toISOString(),
      service: "Louvreum (https://louvreum.netlify.app/)",
      account: {
        id: state.user.id,
        email: state.user.email,
        created_at: state.user.created_at,
      },
      profile: profRes.data || null,
      following: followsRes.error ? [] : (followsRes.data || []),
      daily_scores: scoresRes.data || [],
    };
  }

  async function deleteMyAccount() {
    if (!state.client || !state.user) throw new Error("Vous devez être connecté.");
    const { error } = await state.client.rpc("delete_my_account");
    if (error) throw new Error(friendlyError(error));
    try {
      await state.client.auth.signOut({ scope: "local" });
    } catch {
      /* session already invalidated on server */
    }
    state.user = null;
    state.profile = null;
    notify();
  }

  function onChange(fn) {
    state.listeners.add(fn);
    return () => state.listeners.delete(fn);
  }

  window.LouvreumCloud = {
    init,
    onChange,
    getUser: () => state.user,
    getProfile: () => state.profile,
    isAdmin: () => state.isAdmin,
    isFollowing: (uid) => state.followingIds.has(uid),
    getFollowing: () => [...state.followingProfiles],
    getFollowingIds: () => new Set(state.followingIds),
    isRecoveryMode: () => state.recoveryMode,
    cancelRecovery: () => { state.recoveryMode = false; notify(); },
    isReady: () => Boolean(state.client),
    sendMagicLink,
    sendPasswordReset,
    updatePassword,
    signInPassword,
    signUpPassword,
    signOut,
    saveUsername,
    updateProfileCustomization,
    refreshProfile,
    refreshFollows,
    getPublicProfile,
    searchProfiles,
    followUser,
    unfollowUser,
    getAnnouncement,
    adminGetOverview,
    adminDeleteScore,
    adminRenameUser,
    adminSetAnnouncement,
    getMyDailyScore,
    getMyHistory,
    submitDailyScore,
    getDailyLeaderboard,
    exportMyData,
    deleteMyAccount,
  };
})();
