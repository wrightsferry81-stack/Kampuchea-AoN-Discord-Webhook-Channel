import fs from "node:fs";

const BASE_URL = "https://app.ageofnations.world/api/v1";
const WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;
const COUNTRY_ID = process.env.COUNTRY_ID || "kh";
const STATE_FILE = "./state.json";

if (!WEBHOOK_URL) {
  console.error("Missing DISCORD_WEBHOOK_URL environment variable.");
  process.exit(1);
}

// Load persisted state from repo
let state = { initialized: false, wars: [], battles: [], events: [] };
if (fs.existsSync(STATE_FILE)) {
  state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
}

const seenWars = new Set(state.wars);
const seenBattles = new Set(state.battles);
const seenEvents = new Set(state.events);

async function fetchJson(path) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${path}`);
  return res.json();
}

async function run() {
  const [summaryRes, historyRes] = await Promise.allSettled([
    fetchJson(`/countries/${COUNTRY_ID}/summary`),
    fetchJson(`/countries/${COUNTRY_ID}/history?limit=15`),
  ]);

  const embeds = [];

  // 1. Check Wars & Active Battles
  if (summaryRes.status === "fulfilled") {
    const summary = summaryRes.value;
    const wars = summary.wars || [];
    const battles = summary.activeBattles || summary.battles || [];

    for (const war of wars) {
      const key = String(war.id || `${war.attackerId}-${war.defenderId}`);
      if (!seenWars.has(key)) {
        seenWars.add(key);
        if (state.initialized) {
          embeds.push({
            color: 0xdc2626,
            title: "⚔️ New War Involving Cambodia",
            description: `**${war.attackerName || war.attackerId}** declared war on **${war.defenderName || war.defenderId}**`,
            timestamp: new Date().toISOString(),
          });
        }
      }
    }

    for (const battle of battles) {
      const key = String(battle.id || `${battle.regionId}-${battle.startedAt}`);
      if (!seenBattles.has(key)) {
        seenBattles.add(key);
        if (state.initialized) {
          embeds.push({
            color: 0xf97316,
            title: `🔥 Active Battle in ${battle.regionName || battle.regionId || "Unknown Region"}`,
            fields: [
              { name: "Attacker", value: String(battle.attackerName || battle.attackerId || "Attacker"), inline: true },
              { name: "Defender", value: String(battle.defenderName || battle.defenderId || "Defender"), inline: true },
            ],
            timestamp: battle.startedAt ? new Date(battle.startedAt).toISOString() : new Date().toISOString(),
          });
        }
      }
    }
  }

  // 2. Check History Events (oldest to newest)
  if (historyRes.status === "fulfilled") {
    const raw = historyRes.value;
    const events = Array.isArray(raw) ? raw : raw.events || raw.history || [];

    for (const ev of [...events].reverse()) {
      const key = String(
        ev.id || `${ev.type}-${ev.createdAt || ev.timestamp}-${ev.message || ev.description}`
      );
      if (!seenEvents.has(key)) {
        seenEvents.add(key);
        if (state.initialized) {
          embeds.push({
            color: 0x38bdf8,
            title: "📜 Cambodia Country History",
            description: ev.message || ev.description || ev.type || "New country event recorded.",
            footer: { text: ev.type ? `Event: ${ev.type}` : "Age of Nations" },
            timestamp: ev.createdAt || ev.timestamp
              ? new Date(ev.createdAt || ev.timestamp).toISOString()
              : new Date().toISOString(),
          });
        }
      }
    }
  }

  // Post to Discord Webhook in batches of 10 embeds
  if (state.initialized && embeds.length > 0) {
    for (let i = 0; i < embeds.length; i += 10) {
      const res = await fetch(WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "Cambodia Intelligence",
          embeds: embeds.slice(i, i + 10),
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Discord Webhook failed (${res.status}): ${errText}`);
      }
    }
    console.log(`Posted ${embeds.length} new update(s) to Discord.`);
  } else if (!state.initialized) {
    console.log("Initial seed complete. Future runs will post new updates.");
  } else {
    console.log("No new updates.");
  }

  // Save updated state (capped at last 250 IDs per category)
  const updatedState = {
    initialized: true,
    wars: [...seenWars].slice(-250),
    battles: [...seenBattles].slice(-250),
    events: [...seenEvents].slice(-250),
  };
  fs.writeFileSync(STATE_FILE, JSON.stringify(updatedState, null, 2) + "\n");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});