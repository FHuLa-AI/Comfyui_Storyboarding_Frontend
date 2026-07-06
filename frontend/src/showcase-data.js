/**
 * showcase-data.js — Character "showcase" video prompt library.
 *
 * The Multiscene-Photoshoot WAN LoRA responds far more to prompt STRUCTURE than
 * to the seed, so showcase prompts are assembled from a fixed template plus a
 * library of single-action clauses grouped by "job" archetype. This keeps the
 * data declarative: adding a new job (chef, musician, dancer, idle-combat loop,
 * …) is just another entry in `presets`, and a future LLM writer can replace
 * `buildPrompt` without touching the pipeline.
 *
 *   SB.showcase.listPresets()                  -> [{ id, label }, ...]
 *   SB.showcase.buildPrompt("mage")            -> full prompt string
 *   SB.showcase.buildPrompt("warrior", { gender:"male", environment:"in a forge" })
 */
window.SB = window.SB || {};

SB.showcase = (function () {

    function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

    // Gender drives the noun/pronoun used throughout the template. Default
    // presets are written with gender tokens ({pron} {poss} {obj}); switching
    // gender swaps every reference so the whole prompt stays consistent.
    var GENDER = {
        female: { noun: "woman", pronoun: "she", possessive: "her", object: "her" },
        male:   { noun: "man",   pronoun: "he",  possessive: "his", object: "him" },
    };

    // Job presets — data only. `leadAction` reads after "She appears in <attire>
    // and ..."; `actions` are verb phrases that read after "where she ...".
    var presets = {
        mage: {
            label: "Sorceress / Mage",
            gender: "female",
            attire: "a flowing robe",
            leadAction: "casts spells conjuring a swirling yellow light",
            actions: [
                "adventures through the ruins",
                "casts a purple lightning spell crackling",
                "spins around with {poss} hands stretched out",
                "casts a blue fire spell bursting",
                "casts a green spell that shoots vines out of {poss} hands",
            ],
            environment: "inside a dark temple",
        },
        warrior: {
            label: "Warrior",
            gender: "female",
            attire: "ornate plate armor",
            leadAction: "raises {poss} sword overhead, the steel gleaming",
            actions: [
                "charges forward with {poss} shield raised",
                "swings {poss} greatsword in a wide arc with sparks flying",
                "blocks an unseen blow and counters with a thrust",
                "slams {poss} sword into the ground sending out a shockwave",
                "stands in a ready combat stance with {poss} cape billowing",
            ],
            environment: "on a battlefield at dusk",
        },
    };

    // Reusable single-action clauses, grouped so they can be mixed into any
    // job's prompt (or surfaced in a future picker / used as LLM few-shot
    // examples). Verb-phrase form so they slot in after "where she ...".
    var actionLibrary = {
        generic: [
            "walks toward the camera with a confident stride",
            "turns to look back over {poss} shoulder",
            "crosses {poss} arms and surveys the scene",
            "raises both hands as energy gathers around {obj}",
        ],
        mage: presets.mage.actions.slice(),
        warrior: presets.warrior.actions.slice(),
    };

    /**
     * Assemble the full showcase prompt. `opts` may override any field:
     *   { gender, attire, environment, leadAction, actions:[...] }
     */
    function buildPrompt(presetId, opts) {
        opts = opts || {};
        var p = presets[presetId] || presets.mage;
        var g = GENDER[opts.gender || p.gender] || GENDER.female;
        var noun = g.noun, pron = g.pronoun;
        // Substitute gender tokens so every clause matches the chosen gender.
        function fill(s) {
            return String(s)
                .replace(/\{poss\}/g, g.possessive)
                .replace(/\{pron\}/g, g.pronoun)
                .replace(/\{obj\}/g, g.object)
                .replace(/\{subj\}/g, g.noun);
        }
        var attire = fill(opts.attire || p.attire);
        var env = fill(opts.environment || p.environment);
        var lead = fill(opts.leadAction || p.leadAction);
        var actions = (opts.actions && opts.actions.length) ? opts.actions : p.actions;
        var actionList = actions.map(fill).join(", ");

        return [
            "the " + noun + " appears in various scenes showcasing high quality visual effects and lighting, each scene cuts to the next scene featuring the same " + noun + ".",
            cap(pron) + " appears in " + attire + " and " + lead + ".",
            "Different scenes feature the same " + noun + " in a variety of poses where " + pron + " " + actionList + ".",
            "The scenes feature the same " + noun + " from different focal lengths, such as wide shots, medium shots, facial and close-up shots of the same subject.",
            "The view changes between scenes to show the same subject from different angles such as medium-angle, low-angle and high angle view.",
            cap(pron) + " is alone. The environment is " + env + ".",
        ].join(" ");
    }

    function listPresets() {
        return Object.keys(presets).map(function (id) {
            return { id: id, label: presets[id].label };
        });
    }

    return {
        presets: presets,
        actionLibrary: actionLibrary,
        GENDER: GENDER,
        buildPrompt: buildPrompt,
        listPresets: listPresets,
    };

})();
