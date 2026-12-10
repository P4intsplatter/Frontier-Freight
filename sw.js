// sw.js: precache the app shell and game data, then serve cache-first.
// Bump VERSION on every release so players pick up new files.
const VERSION = "ff-v21";

// mock.js and dev_main.js are dev-only and stay out of the cache.
// The fonts may not exist yet; a missing file is skipped, not fatal.
const PRECACHE = [
  "./",
  "index.html",
  "style.css",
  "manifest.json",
  "src/awards.js",
  "src/combat.js",
  "src/config.js",
  "src/contracts.js",
  "src/economy.js",
  "src/events.js",
  "src/main.js",
  "src/mishaps.js",
  "src/purse.js",
  "src/fleet.js",
  "src/status.js",
  "src/transfer.js",
  "src/guards.js",
  "src/progression.js",
  "src/repair.js",
  "src/seen.js",
  "src/ledger.js",
  "src/ui/ledger_ui.js",
  "src/state.js",
  "src/travel.js",
  "src/ui/audio.js",
  "src/ui/combat_ui.js",
  "src/ui/contracts_ui.js",
  "src/ui/fmt.js",
  "src/ui/hud.js",
  "src/ui/install.js",
  "src/ui/inventory_ui.js",
  "src/ui/map_view.js",
  "src/ui/market_ui.js",
  "src/ui/settings_ui.js",
  "src/ui/splash_ui.js",
  "src/ui/skills_ui.js",
  "data/towns.json",
  "data/goods.json",
  "data/economy.json",
  "data/wagons.json",
  "data/events.json",
  "data/contracts.json",
  "data/skills.json",
  "data/flavor.json",
  "data/mishaps.json",
  "audio/ambient.ogg",
  "audio/cash.ogg",
  "audio/gunshot.ogg",
  "audio/travel.ogg",
  "art/goods_assay_scales.svg",
  "art/goods_barbed_wire.svg",
  "art/goods_bituminous_coal.svg",
  "art/goods_blacksmith_anvils.svg",
  "art/goods_brass_ammunition.svg",
  "art/goods_breeding_horses.svg",
  "art/goods_canned_peaches.svg",
  "art/goods_canvas_bolt.svg",
  "art/goods_cap_ball_revolvers.svg",
  "art/goods_cedar_shingles.svg",
  "art/goods_charcoal_sacks.svg",
  "art/goods_coffee_beans.svg",
  "art/goods_copper_ingots.svg",
  "art/goods_cornmeal.svg",
  "art/goods_denim_bolts.svg",
  "art/goods_draft_oxen.svg",
  "art/goods_dried_beans.svg",
  "art/goods_gateway_whiskey.svg",
  "art/goods_gold_dust.svg",
  "art/goods_hard_tack.svg",
  "art/goods_havana_cigars.svg",
  "art/goods_iron_ore.svg",
  "art/goods_kerosene_drums.svg",
  "art/goods_laudanum_vials.svg",
  "art/goods_lead_galena.svg",
  "art/goods_lever_rifles.svg",
  "art/goods_parlor_organs.svg",
  "art/goods_picks_shovels.svg",
  "art/goods_pine_timber.svg",
  "art/goods_pocket_watches.svg",
  "art/goods_quinine_tincture.svg",
  "art/goods_range_cattle.svg",
  "art/goods_redwood_planks.svg",
  "art/goods_salt_pork.svg",
  "art/goods_silk_ribbons.svg",
  "art/goods_silver_bullion.svg",
  "art/goods_surgeon_kits.svg",
  "art/goods_trail_mules.svg",
  "art/goods_wagon_spokes.svg",
  "art/goods_wool_blankets.svg",
  "art/icon_192.png",
  "art/icon_512.png",
  "art/map.jpg",
  "art/marker_wagon.svg",
  "art/tab_contracts.svg",
  "art/tab_map.svg",
  "art/tab_market.svg",
  "art/tab_skills.svg",
  "art/tab_wagons.svg",
  "art/town_boom.svg",
  "art/town_bust.svg",
  "art/town_normal.svg",
  "art/ui_panel.png",
  "art/wagon_buckboard.svg",
  "art/wagon_conestoga.svg",
  "art/wagon_farm_wagon.svg",
  "art/wagon_freight_wagon.svg",
  "art/wagon_mule_team.svg",
  "art/wagon_stagecoach.svg",
  "fonts/Rye-Regular.woff2",
  "fonts/AlegreyaSans-Regular.woff2",
  "fonts/AlegreyaSans-Bold.woff2",
  "fonts/Caveat-Regular.woff2",
  "fonts/Caveat-Bold.woff2"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) =>
      Promise.allSettled(
        PRECACHE.map((url) =>
          fetch(url, { cache: "reload" }).then((res) => {
            if (!res.ok) throw new Error(url + " " + res.status);
            return cache.put(url, res);
          })
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Code (html, js, css, json) is network-first so editing one file never leaves old and new files mixed;
// the cache is only the offline fallback. Art, fonts and audio are cache-first.
const CODE = /\.(html|js|css|json|webmanifest)$/;

function fallback(req) {
  return caches.match(req, { ignoreSearch: true }).then(
    (hit) => hit || (req.mode === "navigate" ? caches.match("index.html") : Response.error())
  );
}

function networkFirst(req) {
  const net = fetch(req, { cache: "no-cache" }).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(VERSION).then((c) => c.put(req, copy));
    }
    return res;
  });
  const slow = new Promise((_, reject) => setTimeout(() => reject(new Error("slow network")), 4000));
  return Promise.race([net, slow]).catch(() => fallback(req));
}

function cacheFirst(req) {
  return caches.match(req, { ignoreSearch: true }).then((hit) => {
    if (hit) return hit;
    return fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => fallback(req));
  });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  const code = req.mode === "navigate" || url.pathname.endsWith("/") || CODE.test(url.pathname);
  event.respondWith(code ? networkFirst(req) : cacheFirst(req));
});
