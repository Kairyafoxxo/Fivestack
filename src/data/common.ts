// FiveStack starter pack: widely used lineups and sentinel setups.
//
// Spots are given as map callouts ("A Main", "B Site") from Riot's own callout
// data, so they land in the right area on every minimap. They describe the
// common play, not a pixel-exact throw: each entry links to a video search so
// you can see the exact aim, then save it and add your own screenshot.
//
// Abilities are referenced by their in-game name and resolved to the right
// key at runtime, so this survives Riot reshuffling ability slots.

export type Side = "atk" | "def";

export interface CommonLineup {
  agent: string;
  ability: string;
  map: string;
  side: Side;
  site: string;
  title: string;
  /** Callout you throw from. */
  from: string;
  /** Callout it lands on / covers. */
  to: string;
  note: string;
}

export interface SetupPiece {
  ability: string;
  at: string;
  note?: string;
}

export interface CommonSetup {
  agent: string;
  map: string;
  site: string;
  title: string;
  pieces: SetupPiece[];
  note: string;
}

type L = [agent: string, ability: string, map: string, side: Side, site: string, title: string, from: string, to: string, note: string];

const LINEUPS: L[] = [
  // ---------------------------------------------------------------- Sova
  ["Sova", "Recon Bolt", "Ascent", "atk", "A", "Recon onto A site from A Main", "A Main", "A Site", "Opening info for an A hit. Clears generator, the default plant area and the back of site."],
  ["Sova", "Recon Bolt", "Ascent", "atk", "B", "Recon onto B site from B Main", "B Main", "B Site", "Standard B take info. Reveals B site boxes and the back-site corner."],
  ["Sova", "Recon Bolt", "Ascent", "atk", "Mid", "Recon mid courtyard", "Mid Bottom", "Mid Courtyard", "Early-round mid info before the team commits to market or catwalk."],
  ["Sova", "Shock Bolt", "Ascent", "atk", "A", "Double shock on A default plant", "A Main", "A Site", "Post-plant: throw two shocks onto the default plant spot to deny the defuse."],
  ["Sova", "Recon Bolt", "Ascent", "def", "B", "Retake recon onto B site", "Mid Market", "B Site", "Retake info from market. Shows where attackers are holding after plant."],
  ["Sova", "Recon Bolt", "Bind", "atk", "B", "Recon B site from B Long", "B Long", "B Site", "Standard B long hit info. Clears the default and the elbow side of site."],
  ["Sova", "Recon Bolt", "Bind", "atk", "A", "Recon A site from A Short", "A Short", "A Site", "Info for an A short hit, catches players playing site and towards tower."],
  ["Sova", "Shock Bolt", "Bind", "atk", "B", "Shock B Window (hookah)", "B Long", "B Window", "Clears or damages a player holding the hookah window before your team pushes."],
  ["Sova", "Recon Bolt", "Haven", "atk", "C", "Recon C site from C Long", "C Long", "C Site", "C hit info. Covers the C site boxes and the back towards C link."],
  ["Sova", "Recon Bolt", "Haven", "atk", "A", "Recon A site from A Long", "A Long", "A Site", "A long hit info, catches players on site and heaven-side angles."],
  ["Sova", "Recon Bolt", "Haven", "atk", "Mid", "Recon garage from mid", "Mid Courtyard", "C Garage", "Mid control info: is anyone holding garage?"],
  ["Sova", "Recon Bolt", "Icebox", "atk", "B", "Recon B site from B Yellow", "B Yellow", "B Site", "B hit info, covers the B site containers and snowman."],
  ["Sova", "Recon Bolt", "Icebox", "atk", "A", "Recon A site from A Belt", "A Belt", "A Site", "A hit info for the belt/screen push."],
  ["Sova", "Recon Bolt", "Split", "atk", "A", "Recon A site from A Ramps", "A Ramps", "A Site", "A ramps hit info, covers the default and back of site."],
  ["Sova", "Recon Bolt", "Split", "atk", "B", "Recon B site from B Lobby", "B Lobby", "B Site", "B main hit info. Covers the pillar and back-site."],
  ["Sova", "Recon Bolt", "Lotus", "atk", "A", "Recon A site from A Main", "A Main", "A Site", "A main hit info for Lotus A."],
  ["Sova", "Recon Bolt", "Lotus", "atk", "C", "Recon C site from C Main", "C Main", "C Site", "C main hit info, covers C site and the waterfall side."],
  ["Sova", "Recon Bolt", "Sunset", "atk", "B", "Recon B site from B Main", "B Main", "B Site", "B main hit info for Sunset B."],
  ["Sova", "Recon Bolt", "Sunset", "atk", "A", "Recon A site from A Main", "A Main", "A Site", "A main hit info for Sunset A."],
  ["Sova", "Recon Bolt", "Breeze", "atk", "A", "Recon A site from A Lobby", "A Lobby", "A Site", "A hit info, covers pyramids and the back of A."],
  ["Sova", "Recon Bolt", "Breeze", "atk", "B", "Recon B site from B Main", "B Main", "B Site", "B main hit info for Breeze B."],
  ["Sova", "Recon Bolt", "Pearl", "atk", "B", "Recon B site from B Main", "B Main", "B Site", "B long hit info for Pearl B."],
  ["Sova", "Recon Bolt", "Abyss", "atk", "A", "Recon A site from A Main", "A Main", "A Site", "A main hit info for Abyss A."],
  ["Sova", "Recon Bolt", "Abyss", "atk", "B", "Recon B site from B Main", "B Main", "B Site", "B main hit info for Abyss B."],

  // ---------------------------------------------------------------- Viper
  ["Viper", "Toxic Screen", "Ascent", "atk", "B", "B site wall from B Main", "B Main", "B Site", "Wall that splits B site and cuts off the CT and market angles for a B take."],
  ["Viper", "Snake Bite", "Ascent", "atk", "A", "Snake bite A default plant from A Main", "A Main", "A Site", "Post-plant molly onto the A default from the safety of main."],
  ["Viper", "Snake Bite", "Ascent", "atk", "B", "Snake bite B default plant from B Main", "B Main", "B Site", "Post-plant molly onto the B default."],
  ["Viper", "Toxic Screen", "Bind", "atk", "A", "A site wall from A Short", "A Short", "A Site", "Wall that blocks tower and heaven sightlines for an A short take."],
  ["Viper", "Snake Bite", "Bind", "atk", "B", "Snake bite B default from B Long", "B Long", "B Site", "Post-plant molly onto the B default plant."],
  ["Viper", "Snake Bite", "Bind", "atk", "A", "Snake bite A default from A Short", "A Short", "A Site", "Post-plant molly onto the A default plant."],
  ["Viper", "Toxic Screen", "Breeze", "atk", "A", "A site wall from A Lobby", "A Lobby", "A Site", "Long A wall that blocks the bridge and back-site so your team can take A."],
  ["Viper", "Toxic Screen", "Icebox", "atk", "B", "B site wall from B Yellow", "B Yellow", "B Site", "Classic B wall: cuts the site from snowman and back-site angles."],
  ["Viper", "Snake Bite", "Icebox", "atk", "B", "Snake bite B default from B Yellow", "B Yellow", "B Site", "Post-plant molly onto the B default plant."],
  ["Viper", "Toxic Screen", "Lotus", "atk", "C", "C site wall from C Main", "C Main", "C Site", "Wall across C so the team can plant safe from waterfall and C hall."],
  ["Viper", "Poison Cloud", "Haven", "atk", "C", "Orb for C site cross from C Long", "C Long", "C Site", "One-way style orb to cross C site safely."],
  ["Viper", "Snake Bite", "Haven", "atk", "C", "Snake bite C default from C Long", "C Long", "C Site", "Post-plant molly onto the C default."],
  ["Viper", "Toxic Screen", "Pearl", "atk", "B", "B site wall from B Main", "B Main", "B Site", "B long wall for a Pearl B execute."],
  ["Viper", "Toxic Screen", "Sunset", "atk", "A", "A site wall from A Main", "A Main", "A Site", "Wall that isolates A site from the CT side."],

  // ---------------------------------------------------------------- Brimstone
  ["Brimstone", "Incendiary", "Ascent", "atk", "A", "Molly A default plant from A Main", "A Main", "A Site", "Post-plant molly from main."],
  ["Brimstone", "Incendiary", "Ascent", "atk", "B", "Molly B default plant from B Main", "B Main", "B Site", "Post-plant molly from main."],
  ["Brimstone", "Incendiary", "Bind", "atk", "B", "Molly B default plant from B Long", "B Long", "B Site", "Post-plant molly from long."],
  ["Brimstone", "Incendiary", "Bind", "atk", "A", "Molly A default plant from A Short", "A Short", "A Site", "Post-plant molly from short."],
  ["Brimstone", "Incendiary", "Haven", "atk", "C", "Molly C default plant from C Long", "C Long", "C Site", "Post-plant molly from long."],
  ["Brimstone", "Incendiary", "Split", "atk", "B", "Molly B default plant from B Lobby", "B Lobby", "B Site", "Post-plant molly from main."],
  ["Brimstone", "Incendiary", "Lotus", "atk", "C", "Molly C default plant from C Main", "C Main", "C Site", "Post-plant molly from C main."],
  ["Brimstone", "Incendiary", "Sunset", "atk", "A", "Molly A default plant from A Main", "A Main", "A Site", "Post-plant molly from A main."],
  ["Brimstone", "Incendiary", "Icebox", "atk", "B", "Molly B default plant from B Yellow", "B Yellow", "B Site", "Post-plant molly from yellow."],

  // ---------------------------------------------------------------- KAY/O
  ["KAY/O", "ZERO/point", "Ascent", "atk", "A", "Knife A site from A Main", "A Main", "A Site", "Suppress and reveal A site anchors before the hit."],
  ["KAY/O", "ZERO/point", "Ascent", "atk", "B", "Knife B site from B Main", "B Main", "B Site", "Suppress and reveal B site anchors before the hit."],
  ["KAY/O", "ZERO/point", "Bind", "atk", "A", "Knife A site from A Short", "A Short", "A Site", "Suppress A site before an A short hit."],
  ["KAY/O", "ZERO/point", "Haven", "atk", "C", "Knife C site from C Long", "C Long", "C Site", "Suppress C site before the C hit."],
  ["KAY/O", "FRAG/ment", "Bind", "atk", "B", "Frag B default from B Long", "B Long", "B Site", "Post-plant frag onto the B default."],

  // ---------------------------------------------------------------- Fade
  ["Fade", "Haunt", "Ascent", "atk", "A", "Haunt A site from A Main", "A Main", "A Site", "Reveal A site before the hit."],
  ["Fade", "Haunt", "Bind", "atk", "B", "Haunt B site from B Long", "B Long", "B Site", "Reveal B site before the long hit."],
  ["Fade", "Haunt", "Lotus", "atk", "A", "Haunt A site from A Main", "A Main", "A Site", "Reveal A site before the hit."],
  ["Fade", "Haunt", "Split", "atk", "B", "Haunt B site from B Lobby", "B Lobby", "B Site", "Reveal B site before the hit."],

  // ---------------------------------------------------------------- Killjoy / Gekko / Harbor
  ["Killjoy", "Nanoswarm", "Ascent", "atk", "A", "Post-plant nanoswarm on A default", "A Main", "A Site", "Throw from main after the plant to deny the defuse."],
  ["Killjoy", "Nanoswarm", "Bind", "atk", "B", "Post-plant nanoswarm on B default", "B Long", "B Site", "Throw from long after the plant to deny the defuse."],
  ["Gekko", "Mosh Pit", "Ascent", "atk", "B", "Mosh B default from B Main", "B Main", "B Site", "Post-plant mosh onto the B default."],
  ["Gekko", "Mosh Pit", "Lotus", "atk", "A", "Mosh A default from A Main", "A Main", "A Site", "Post-plant mosh onto the A default."],
  ["Harbor", "High Tide", "Lotus", "atk", "A", "Wall A site from A Main", "A Main", "A Site", "Curved wall to cross A safely."],
];

const S = (agent: string, map: string, site: string, title: string, pieces: SetupPiece[], note: string): CommonSetup => ({
  agent,
  map,
  site,
  title,
  pieces,
  note,
});

export const COMMON_SETUPS: CommonSetup[] = [
  // ---------------------------------------------------------------- Killjoy
  S("Killjoy", "Ascent", "B", "B site anchor", [
    { ability: "TURRET", at: "B Site", note: "watching B Main" },
    { ability: "ALARMBOT", at: "B Main" },
    { ability: "Nanoswarm", at: "B Site", note: "on the default plant" },
    { ability: "Nanoswarm", at: "B Lobby", note: "for the main rush" },
  ], "Classic solo B anchor: turret holds main, alarmbot catches the first push, nanos on default."),
  S("Killjoy", "Ascent", "A", "A site anchor", [
    { ability: "TURRET", at: "A Site", note: "watching A Main" },
    { ability: "ALARMBOT", at: "A Main" },
    { ability: "Nanoswarm", at: "A Site", note: "on the default plant" },
  ], "Turret on A main, alarmbot in main, nanos on default."),
  S("Killjoy", "Bind", "B", "B site anchor", [
    { ability: "TURRET", at: "B Site", note: "watching B Long" },
    { ability: "ALARMBOT", at: "B Long" },
    { ability: "Nanoswarm", at: "B Site" },
  ], "Hold B long with turret and alarmbot; nanos on the default."),
  S("Killjoy", "Bind", "A", "A site anchor", [
    { ability: "TURRET", at: "A Site", note: "watching A Short" },
    { ability: "ALARMBOT", at: "A Short" },
    { ability: "Nanoswarm", at: "A Site" },
  ], "Hold A short; nanos on the default."),
  S("Killjoy", "Haven", "C", "C site anchor", [
    { ability: "TURRET", at: "C Site", note: "watching C Long" },
    { ability: "ALARMBOT", at: "C Long" },
    { ability: "Nanoswarm", at: "C Site" },
  ], "Turret long, alarmbot long, nanos on site."),
  S("Killjoy", "Lotus", "A", "A site anchor", [
    { ability: "TURRET", at: "A Site", note: "watching A Main" },
    { ability: "ALARMBOT", at: "A Main" },
    { ability: "Nanoswarm", at: "A Site" },
  ], "Hold A main; nanos on the default."),
  S("Killjoy", "Sunset", "B", "B site anchor", [
    { ability: "TURRET", at: "B Site", note: "watching B Main" },
    { ability: "ALARMBOT", at: "B Main" },
    { ability: "Nanoswarm", at: "B Site" },
  ], "Hold B main; nanos on the default."),
  S("Killjoy", "Icebox", "B", "B site anchor", [
    { ability: "TURRET", at: "B Site", note: "watching B Yellow" },
    { ability: "ALARMBOT", at: "B Yellow" },
    { ability: "Nanoswarm", at: "B Site" },
  ], "Hold yellow; nanos on the default."),
  S("Killjoy", "Split", "B", "B site anchor", [
    { ability: "TURRET", at: "B Site", note: "watching B Lobby" },
    { ability: "ALARMBOT", at: "B Lobby" },
    { ability: "Nanoswarm", at: "B Site" },
  ], "Hold B main; nanos on the default."),

  // ---------------------------------------------------------------- Cypher
  S("Cypher", "Ascent", "B", "B main lockdown", [
    { ability: "Trapwire", at: "B Main" },
    { ability: "Cyber Cage", at: "B Main" },
    { ability: "Spycam", at: "B Site", note: "looking at B Main" },
  ], "Trip main, cage ready, camera on the main entrance."),
  S("Cypher", "Ascent", "A", "A main and tree", [
    { ability: "Trapwire", at: "A Main" },
    { ability: "Trapwire", at: "A Tree" },
    { ability: "Spycam", at: "A Site" },
  ], "Trips on both A entrances, camera on site."),
  S("Cypher", "Bind", "A", "A short and bath", [
    { ability: "Trapwire", at: "A Short" },
    { ability: "Trapwire", at: "A Bath" },
    { ability: "Spycam", at: "A Site" },
  ], "Trip both A entrances, camera on site."),
  S("Cypher", "Bind", "B", "B long hold", [
    { ability: "Trapwire", at: "B Long" },
    { ability: "Cyber Cage", at: "B Long" },
    { ability: "Spycam", at: "B Site" },
  ], "Trip long, cage ready, camera on site."),
  S("Cypher", "Haven", "C", "C long hold", [
    { ability: "Trapwire", at: "C Long" },
    { ability: "Cyber Cage", at: "C Long" },
    { ability: "Spycam", at: "C Site" },
  ], "Trip long, cage ready, camera on site."),
  S("Cypher", "Haven", "A", "A long and sewer", [
    { ability: "Trapwire", at: "A Long" },
    { ability: "Trapwire", at: "A Sewer" },
    { ability: "Spycam", at: "A Site" },
  ], "Trips on both A entrances, camera on site."),
  S("Cypher", "Split", "B", "B main hold", [
    { ability: "Trapwire", at: "B Lobby" },
    { ability: "Cyber Cage", at: "B Lobby" },
    { ability: "Spycam", at: "B Site" },
  ], "Trip main, cage ready, camera on site."),
  S("Cypher", "Breeze", "B", "B tunnel hold", [
    { ability: "Trapwire", at: "B Tunnel" },
    { ability: "Trapwire", at: "B Main" },
    { ability: "Spycam", at: "B Site" },
  ], "Trips on both B entrances, camera on site."),
  S("Cypher", "Icebox", "B", "B yellow hold", [
    { ability: "Trapwire", at: "B Yellow" },
    { ability: "Cyber Cage", at: "B Yellow" },
    { ability: "Spycam", at: "B Site" },
  ], "Trip yellow, cage ready, camera on site."),
  S("Cypher", "Lotus", "C", "C main hold", [
    { ability: "Trapwire", at: "C Main" },
    { ability: "Cyber Cage", at: "C Main" },
    { ability: "Spycam", at: "C Site" },
  ], "Trip main, cage ready, camera on site."),
  S("Cypher", "Sunset", "B", "B main hold", [
    { ability: "Trapwire", at: "B Main" },
    { ability: "Cyber Cage", at: "B Main" },
    { ability: "Spycam", at: "B Site" },
  ], "Trip main, cage ready, camera on site."),
  S("Cypher", "Pearl", "B", "B long hold", [
    { ability: "Trapwire", at: "B Main" },
    { ability: "Cyber Cage", at: "B Main" },
    { ability: "Spycam", at: "B Site" },
  ], "Trip long, cage ready, camera on site."),

  // ---------------------------------------------------------------- Chamber
  S("Chamber", "Ascent", "A", "A main hold", [
    { ability: "Trademark", at: "A Main" },
    { ability: "Rendezvous", at: "A Site", note: "anchor to fall back to" },
  ], "Trap main, teleport anchor on site so you can take a pick and escape."),
  S("Chamber", "Bind", "B", "B long hold", [
    { ability: "Trademark", at: "B Long" },
    { ability: "Rendezvous", at: "B Site" },
  ], "Trap long, teleport anchor on site."),
  S("Chamber", "Haven", "A", "A long hold", [
    { ability: "Trademark", at: "A Long" },
    { ability: "Rendezvous", at: "A Site" },
  ], "Trap long, teleport anchor on site."),
  S("Chamber", "Breeze", "A", "A main hold", [
    { ability: "Trademark", at: "A Lobby" },
    { ability: "Rendezvous", at: "A Site" },
  ], "Trap the A entrance, teleport anchor on site."),
  S("Chamber", "Icebox", "B", "B yellow hold", [
    { ability: "Trademark", at: "B Yellow" },
    { ability: "Rendezvous", at: "B Site" },
  ], "Trap yellow, teleport anchor on site."),

  // ---------------------------------------------------------------- Deadlock
  S("Deadlock", "Ascent", "B", "B main lock", [
    { ability: "Sonic Sensor", at: "B Main" },
    { ability: "Barrier Mesh", at: "B Main", note: "block the main choke" },
    { ability: "GravNet", at: "B Site" },
  ], "Sensor catches the rush, mesh blocks the choke, gravnet for the retake."),
  S("Deadlock", "Lotus", "C", "C main lock", [
    { ability: "Sonic Sensor", at: "C Main" },
    { ability: "Barrier Mesh", at: "C Main" },
    { ability: "GravNet", at: "C Site" },
  ], "Sensor main, mesh the choke, gravnet the retake."),
  S("Deadlock", "Sunset", "A", "A main lock", [
    { ability: "Sonic Sensor", at: "A Main" },
    { ability: "Barrier Mesh", at: "A Main" },
    { ability: "GravNet", at: "A Site" },
  ], "Sensor main, mesh the choke, gravnet the retake."),

  // ---------------------------------------------------------------- Vyse
  S("Vyse", "Ascent", "B", "B main hold", [
    { ability: "Razorvine", at: "B Main" },
    { ability: "Shear", at: "B Main", note: "on the main choke" },
    { ability: "Arc Rose", at: "B Site" },
  ], "Razorvine slows the rush, shear splits the push, rose flashes the site entry."),
  S("Vyse", "Bind", "A", "A short hold", [
    { ability: "Razorvine", at: "A Short" },
    { ability: "Shear", at: "A Short" },
    { ability: "Arc Rose", at: "A Site" },
  ], "Slow and split the A short push."),
  S("Vyse", "Abyss", "B", "B main hold", [
    { ability: "Razorvine", at: "B Main" },
    { ability: "Shear", at: "B Main" },
    { ability: "Arc Rose", at: "B Site" },
  ], "Slow and split the B main push."),

  // ---------------------------------------------------------------- Sage
  S("Sage", "Ascent", "B", "B main wall", [
    { ability: "Barrier Orb", at: "B Main", note: "wall off main" },
    { ability: "Slow Orb", at: "B Lobby" },
  ], "Wall main to delay a B rush, slow behind it."),
  S("Sage", "Split", "Mid", "Mid wall", [
    { ability: "Barrier Orb", at: "Mid Top" },
    { ability: "Slow Orb", at: "Mid Bottom" },
  ], "Wall mid to stop attackers taking mid control."),
  S("Sage", "Icebox", "B", "B site wall", [
    { ability: "Barrier Orb", at: "B Yellow" },
    { ability: "Slow Orb", at: "B Yellow" },
  ], "Wall yellow to delay the B push."),
];

export const COMMON_LINEUPS: CommonLineup[] = LINEUPS.map(([agent, ability, map, side, site, title, from, to, note]) => ({
  agent,
  ability,
  map,
  side,
  site,
  title,
  from,
  to,
  note,
}));

/** YouTube search for the exact throw. */
export function howToUrl(agent: string, ability: string, map: string, title: string) {
  const q = `${agent} ${ability} ${map} ${title} lineup valorant`;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
}
