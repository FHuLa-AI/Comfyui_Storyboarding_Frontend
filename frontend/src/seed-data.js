/**
 * seed-data.js — Test/demo data for all entity types.
 *
 * Called from _initState when an entity type has zero entries.
 * Provides a realistic starting point so the app isn't empty on first launch
 * or after a database reset.
 *
 * Loaded after: state.js (needs loadEntities, saveEntities, makeArchProfile, ARCH_LABELS)
 * Loaded before: main.js (needs seed data before first render)
 */
window.SB = window.SB || {};

SB._uid = function () {
    return Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
};

/**
 * Build a 4-arch render-profile set from two dialect variants:
 *   - `tags`    → booru/tag style, used for illustrious (SDXL) + anima.
 *   - `natural` → natural-language sentence, used for flux + z-image.
 * The illustrious profile is the default. desc2 (motion/video) is shared.
 * Per-arch image LoRAs can be supplied via `loras[arch]`.
 */
function mkProfiles(tags, natural, desc2, loras) {
    loras = loras || {};
    function p(arch, desc1, isDefault) {
        return SB.makeArchProfile(arch, {
            desc1: desc1, desc2: desc2 || "", imageLoras: loras[arch] || [],
        }, isDefault);
    }
    return [
        p("illustrious", tags, true),
        p("flux", natural, false),
        p("anima", tags, false),
        p("z-image", natural, false),
    ];
}

SB.SEED_DATA = {

    // Styles are single-model: each maps to one base-model arch (modelArch).
    // A spread of archs is provided so shots can be composed in any of them.
    styles: [
        {
            id: "seed_style_anime", name: "Anime Cel", tag: "anime_cel",
            desc1: "anime cel shading, vibrant colors, clean lineart, dynamic lighting, detailed eyes",
            desc2: "anime style, cel shaded, bold outlines, cinematic composition",
            notes: "General-purpose anime style (SDXL/Illustrious).",
            checkpoint: "", modelArch: "illustrious", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_style_watercolor", name: "Watercolor", tag: "watercolor",
            desc1: "watercolor painting, soft edges, paper texture, flowing pigments, artistic wash",
            desc2: "watercolor illustration, hand-painted look, muted palette, wet-on-wet technique",
            notes: "Painterly watercolor aesthetic (SDXL/Illustrious).",
            checkpoint: "", modelArch: "illustrious", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_style_flux_cine", name: "Flux Cinematic", tag: "flux_cine",
            desc1: "cinematic photoreal, natural light, shallow depth of field, filmic color grading",
            desc2: "cinematic film look, photographic realism",
            notes: "Flux.1 Dev — natural-language cinematic look.",
            checkpoint: "", modelArch: "flux", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_style_anima_soft", name: "Anima Soft", tag: "anima_soft",
            desc1: "soft anime illustration, gentle shading, pastel palette, clean lines",
            desc2: "soft anime style, delicate rendering",
            notes: "Anima (Lumina2) — soft anime aesthetic.",
            checkpoint: "", modelArch: "anima", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_style_zturbo", name: "Z Turbo", tag: "z_turbo",
            desc1: "crisp detailed render, balanced lighting, high fidelity, clean composition",
            desc2: "z-image turbo style, sharp detail",
            notes: "Z-Image Turbo — fast high-fidelity render.",
            checkpoint: "", modelArch: "z-image", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
    ],

    characters: [
        {
            id: "seed_char_hero", name: "Kael", tag: "kael",
            desc1: "young man, silver hair, blue eyes, leather armor, confident stance",
            desc2: "kael, silver-haired swordsman, athletic build, scar on left cheek",
            notes: "Main protagonist. Uses dual swords.",
            canonical: "young man named Kael, silver hair, blue eyes, athletic build, scar on left cheek, dual swords",
            profiles: mkProfiles(
                "1boy, kael, silver hair, blue eyes, leather armor, dual swords, confident, scar on cheek",
                "A confident young man named Kael with silver hair and blue eyes, wearing leather armor and carrying dual swords, a scar on his left cheek.",
                "kael, silver-haired swordsman, athletic build, scar on left cheek"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: ["kael_battle", "kael_casual"], parentId: null,
        },
        {
            id: "seed_char_hero_battle", name: "Kael (Battle)", tag: "kael_battle",
            desc1: "kael wearing full plate armor, dual swords drawn, battle-ready",
            desc2: "kael in combat gear, steel pauldrons, glowing rune on blade",
            notes: "Battle outfit variant.",
            canonical: "Kael in full plate armor, steel pauldrons, both swords drawn, glowing rune on the blade",
            profiles: mkProfiles(
                "1boy, kael, full plate armor, steel pauldrons, dual swords drawn, glowing rune, battle-ready",
                "Kael clad in full plate armor with steel pauldrons, both swords drawn and a glowing rune on the blade, ready for battle.",
                "kael in combat gear, steel pauldrons, glowing rune on blade"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: "seed_char_hero",
        },
        {
            id: "seed_char_hero_casual", name: "Kael (Casual)", tag: "kael_casual",
            desc1: "kael in simple tunic and trousers, relaxed, no weapons",
            desc2: "kael off-duty, linen shirt, leather belt, calm demeanor",
            notes: "Casual/town outfit variant.",
            canonical: "Kael off-duty in a linen tunic and trousers, leather belt, unarmed, relaxed",
            profiles: mkProfiles(
                "1boy, kael, linen tunic, trousers, leather belt, relaxed, unarmed",
                "Kael off-duty in a simple linen tunic and trousers with a leather belt, relaxed and unarmed.",
                "kael off-duty, linen shirt, leather belt, calm demeanor"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: "seed_char_hero",
        },
        {
            id: "seed_char_mage", name: "Lyra", tag: "lyra",
            desc1: "young woman, dark curly hair, amber eyes, flowing robes, arcane staff",
            desc2: "lyra, mage, intricate robe patterns, glowing sigils on hands",
            notes: "Supporting character. Fire/lightning magic.",
            canonical: "young woman named Lyra, dark curly hair, amber eyes, mage robes, arcane staff, glowing sigils on hands",
            profiles: mkProfiles(
                "1girl, lyra, dark curly hair, amber eyes, flowing robes, arcane staff, glowing sigils",
                "A young woman named Lyra with dark curly hair and amber eyes, wearing flowing patterned robes and holding an arcane staff, glowing sigils on her hands.",
                "lyra, mage, intricate robe patterns, glowing sigils on hands"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_char_villain", name: "Drath", tag: "drath",
            desc1: "tall imposing figure, pale skin, black cloak, red eyes, jagged crown",
            desc2: "drath, dark lord, shadow tendrils, menacing presence, ornate dark armor",
            notes: "Antagonist. Commands shadow magic.",
            canonical: "tall imposing dark lord named Drath, pale skin, red eyes, black cloak, ornate dark armor, jagged crown",
            profiles: mkProfiles(
                "1boy, drath, tall, pale skin, red eyes, black cloak, ornate dark armor, jagged crown, shadow tendrils",
                "A tall, imposing dark lord named Drath with pale skin and red eyes, draped in a black cloak and ornate dark armor beneath a jagged crown, shadow tendrils curling around him.",
                "drath, dark lord, shadow tendrils, menacing presence, ornate dark armor"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
    ],

    locations: [
        {
            id: "seed_loc_castle", name: "Crystal Keep", tag: "crystal_keep",
            desc1: "towering crystal castle, iridescent spires, floating bridges, sunset sky",
            desc2: "crystal keep, magical fortress, prismatic walls reflecting light, grand entrance",
            notes: "Main castle location. Interior and exterior shots.",
            canonical: "towering crystal castle, iridescent spires, floating bridges, prismatic walls",
            profiles: mkProfiles(
                "towering crystal castle, iridescent spires, floating bridges, sunset sky, prismatic walls",
                "A towering crystal castle with iridescent spires and floating bridges, prismatic walls reflecting a sunset sky.",
                "crystal keep, magical fortress, prismatic walls reflecting light, grand entrance"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: ["crystal_throne", "crystal_courtyard"], parentId: null,
        },
        {
            id: "seed_loc_throne", name: "Throne Room", tag: "crystal_throne",
            desc1: "vast throne room, crystal pillars, stained glass ceiling, royal carpet",
            desc2: "crystal keep throne room, ornate crystal throne, ambient magical lighting",
            notes: "Interior — throne room of Crystal Keep.",
            canonical: "vast throne room, crystal pillars, stained-glass ceiling, ornate crystal throne, royal carpet",
            profiles: mkProfiles(
                "vast throne room, crystal pillars, stained glass ceiling, royal carpet, ornate crystal throne",
                "A vast throne room with crystal pillars and a stained-glass ceiling, an ornate crystal throne on a royal carpet under ambient magical light.",
                "crystal keep throne room, ornate crystal throne, ambient magical lighting"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: "seed_loc_castle",
        },
        {
            id: "seed_loc_courtyard", name: "Courtyard", tag: "crystal_courtyard",
            desc1: "open courtyard, crystal fountain, flowering vines, cobblestone paths",
            desc2: "crystal keep courtyard, gardens, sparkling water features, warm daylight",
            notes: "Exterior — courtyard with gardens.",
            canonical: "open courtyard, crystal fountain, flowering vines, cobblestone paths",
            profiles: mkProfiles(
                "open courtyard, crystal fountain, flowering vines, cobblestone paths, warm daylight",
                "An open courtyard with a crystal fountain, flowering vines and cobblestone paths in warm daylight.",
                "crystal keep courtyard, gardens, sparkling water features, warm daylight"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: "seed_loc_castle",
        },
        {
            id: "seed_loc_forest", name: "Elderwood", tag: "elderwood",
            desc1: "ancient forest, massive trees, bioluminescent mushrooms, misty atmosphere",
            desc2: "elderwood forest, overgrown ruins, dappled light, mystical ambiance",
            notes: "Dark enchanted forest. Good for journey/encounter scenes.",
            canonical: "ancient misty forest, massive trees, bioluminescent mushrooms, overgrown ruins",
            profiles: mkProfiles(
                "ancient forest, massive trees, bioluminescent mushrooms, misty atmosphere, overgrown ruins",
                "An ancient misty forest of massive trees and bioluminescent mushrooms, overgrown ruins in dappled light.",
                "elderwood forest, overgrown ruins, dappled light, mystical ambiance"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_loc_tavern", name: "The Rusty Helm", tag: "rusty_helm",
            desc1: "cozy medieval tavern, wooden beams, roaring fireplace, warm candlelight",
            desc2: "rusty helm tavern interior, mugs on bar, crowded, smoky atmosphere",
            notes: "Tavern for dialogue and rest scenes.",
            canonical: "cozy medieval tavern, wooden beams, roaring fireplace, warm candlelight",
            profiles: mkProfiles(
                "cozy medieval tavern, wooden beams, roaring fireplace, warm candlelight, mugs on bar",
                "A cozy medieval tavern with wooden beams, a roaring fireplace and warm candlelight, mugs on the bar in a smoky crowded room.",
                "rusty helm tavern interior, mugs on bar, crowded, smoky atmosphere"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
    ],

    actions: [
        {
            id: "seed_act_idle", name: "Standing Idle", tag: "standing_idle",
            desc1: "standing naturally, relaxed pose, weight on one leg, arms at sides",
            desc2: "idle standing pose, neutral expression, balanced posture",
            notes: "Default neutral pose.", canonical: "",
            profiles: mkProfiles(
                "standing naturally, relaxed pose, weight on one leg, arms at sides",
                "standing naturally in a relaxed pose, weight on one leg, arms at their sides",
                "idle standing pose, neutral expression, balanced posture"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_sword", name: "Sword Strike", tag: "sword_strike",
            desc1: "dynamic sword swing, mid-slash, motion blur on blade, aggressive stance",
            desc2: "attacking with sword, lunging forward, determined expression",
            notes: "Combat action — melee attack.", canonical: "",
            profiles: mkProfiles(
                "dynamic sword swing, mid-slash, motion blur on blade, aggressive stance",
                "mid-swing with a sword, lunging forward in an aggressive stance with motion blur on the blade",
                "attacking with sword, lunging forward, determined expression"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_cast", name: "Casting Spell", tag: "casting_spell",
            desc1: "hands raised, magical energy gathering, glowing runes, concentrated expression",
            desc2: "channeling magic, arcane circles forming, dramatic lighting from spell",
            notes: "Magic casting action. Works with mage characters.", canonical: "",
            profiles: mkProfiles(
                "hands raised, magical energy gathering, glowing runes, concentrated expression",
                "hands raised as magical energy gathers, glowing runes forming, expression focused",
                "channeling magic, arcane circles forming, dramatic lighting from spell"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_walk", name: "Walking", tag: "walking",
            desc1: "walking forward, mid-stride, natural gait, arms swinging",
            desc2: "walking pose, one foot forward, casual pace, looking ahead",
            notes: "Basic locomotion. Good for journey scenes.", canonical: "",
            profiles: mkProfiles(
                "walking forward, mid-stride, natural gait, arms swinging",
                "walking forward mid-stride with a natural gait, arms swinging",
                "walking pose, one foot forward, casual pace, looking ahead"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_sit", name: "Sitting", tag: "sitting",
            desc1: "sitting on chair or edge, relaxed posture, hands resting, calm expression",
            desc2: "seated pose, leaning slightly forward, conversational body language",
            notes: "Dialogue/rest pose. Good for tavern and throne scenes.", canonical: "",
            profiles: mkProfiles(
                "sitting on chair or edge, relaxed posture, hands resting, calm expression",
                "seated and relaxed, leaning slightly forward with hands resting, calm expression",
                "seated pose, leaning slightly forward, conversational body language"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_run", name: "Running", tag: "running",
            desc1: "running at full sprint, leaning forward, arms pumping, dynamic motion",
            desc2: "running pose, both feet off ground mid-stride, urgent expression",
            notes: "Fast locomotion. Good for chase and escape scenes.", canonical: "",
            profiles: mkProfiles(
                "running at full sprint, leaning forward, arms pumping, dynamic motion",
                "sprinting at full speed, leaning forward with arms pumping",
                "running pose, both feet off ground mid-stride, urgent expression"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_jump", name: "Jumping", tag: "jumping",
            desc1: "leaping into the air, knees bent, arms raised, airborne",
            desc2: "mid-jump pose, body extended upward, energetic expression",
            notes: "Aerial action. Good for platforming and acrobatic moments.", canonical: "",
            profiles: mkProfiles(
                "leaping into the air, knees bent, arms raised, airborne",
                "leaping into the air with knees bent and arms raised, airborne",
                "mid-jump pose, body extended upward, energetic expression"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_kneel", name: "Kneeling", tag: "kneeling",
            desc1: "kneeling on one knee, head bowed, hand on chest, solemn posture",
            desc2: "kneeling pose, respectful or defeated body language, lowered gaze",
            notes: "Oath, defeat, or reverence pose. Good for dramatic story beats.", canonical: "",
            profiles: mkProfiles(
                "kneeling on one knee, head bowed, hand on chest, solemn posture",
                "kneeling on one knee with head bowed and a hand on the chest, solemn",
                "kneeling pose, respectful or defeated body language, lowered gaze"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_crouch", name: "Crouching", tag: "crouching",
            desc1: "crouched low to the ground, weight balanced, ready to move, alert",
            desc2: "crouching pose, compact and tense, watchful expression",
            notes: "Stealth or ready stance. Good for sneaking and ambush scenes.", canonical: "",
            profiles: mkProfiles(
                "crouched low to the ground, weight balanced, ready to move, alert",
                "crouched low to the ground, balanced and alert, ready to move",
                "crouching pose, compact and tense, watchful expression"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_bow", name: "Aiming Bow", tag: "aiming_bow",
            desc1: "drawing a bow, arrow nocked, string pulled taut, focused aim",
            desc2: "archery pose, one arm extended, sighting along the arrow, steady stance",
            notes: "Ranged combat action. Works with archer characters.", canonical: "",
            profiles: mkProfiles(
                "drawing a bow, arrow nocked, string pulled taut, focused aim",
                "drawing a bow with an arrow nocked and the string pulled taut, focused aim",
                "archery pose, one arm extended, sighting along the arrow, steady stance"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_guard", name: "Combat Stance", tag: "combat_stance",
            desc1: "defensive guard, weapon raised, weight on back foot, braced and ready",
            desc2: "fighting stance, alert and balanced, intense focused expression",
            notes: "Pre-combat ready pose. Good for standoffs and duels.", canonical: "",
            profiles: mkProfiles(
                "defensive guard, weapon raised, weight on back foot, braced and ready",
                "in a defensive guard with weapon raised, braced on the back foot",
                "fighting stance, alert and balanced, intense focused expression"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_fallen", name: "Fallen", tag: "fallen",
            desc1: "collapsed on the ground, propped on one arm, struggling to rise, exhausted",
            desc2: "fallen pose, body low, pained or weary expression",
            notes: "Defeat or injury pose. Good for aftermath and low-point scenes.", canonical: "",
            profiles: mkProfiles(
                "collapsed on the ground, propped on one arm, struggling to rise, exhausted",
                "collapsed on the ground, propped on one arm and struggling to rise, exhausted",
                "fallen pose, body low, pained or weary expression"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_cheer", name: "Celebrating", tag: "celebrating",
            desc1: "arms thrown up in triumph, fists raised, jubilant expression",
            desc2: "celebration pose, energetic and joyful, head tilted back",
            notes: "Victory or joy pose. Good for triumphant and festive scenes.", canonical: "",
            profiles: mkProfiles(
                "arms thrown up in triumph, fists raised, jubilant expression",
                "throwing both arms up in triumph with fists raised, jubilant",
                "celebration pose, energetic and joyful, head tilted back"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_point", name: "Pointing", tag: "pointing",
            desc1: "arm extended, finger pointing forward, commanding gesture, decisive",
            desc2: "pointing pose, directing attention outward, assertive expression",
            notes: "Command or discovery pose. Good for leadership and reveal moments.", canonical: "",
            profiles: mkProfiles(
                "arm extended, finger pointing forward, commanding gesture, decisive",
                "one arm extended, finger pointing forward in a commanding gesture",
                "pointing pose, directing attention outward, assertive expression"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
        {
            id: "seed_act_crossed", name: "Arms Crossed", tag: "arms_crossed",
            desc1: "standing with arms crossed over chest, weight settled, confident posture",
            desc2: "arms-crossed pose, composed and self-assured, level gaze",
            notes: "Confident or skeptical pose. Good for dialogue and confrontation scenes.", canonical: "",
            profiles: mkProfiles(
                "standing with arms crossed over chest, weight settled, confident posture",
                "standing with arms crossed over the chest, composed and confident",
                "arms-crossed pose, composed and self-assured, level gaze"),
            checkpoint: "", imageLoras: [], wanLoras: [], childTags: [], parentId: null,
        },
    ],
};

/**
 * Seed empty entity types with test data.
 * Called from _initState after db.init().
 * Only populates types that have zero entries — never overwrites user data.
 */
SB._seedTestData = function () {
    var seeded = false;
    SB.ENTITY_TYPES.forEach(function (type) {
        var existing = SB.loadEntities(type);
        if (existing.length === 0 && SB.SEED_DATA[type]) {
            SB.saveEntities(type, SB.SEED_DATA[type]);
            seeded = true;
            console.log("[seed] Populated", type, "with", SB.SEED_DATA[type].length, "test entities");
        }
    });
    return seeded;
};
