// ============================================================
// combatreminders.js — Assistant de combat contextuel (Phase 1 : réactions)
//
// Dépend de Midi-QOL. Quand un PJ est réellement ciblé par une attaque, on
// propose ses réactions dans un pop-up côté joueur ET on prévient le MJ de sa
// party (« X réfléchit à une réaction… »). Dès que le joueur choisit (ou passe),
// la notification du MJ se ferme.
//
// Phases suivantes (réglages déjà en place) : actions bonus utiles (Smite),
// maîtrises d'arme, avantage/désavantage.
// © 2026 Soruta.
// ============================================================

import { MOD } from "./const.js";
import { journal } from "./log.js";
import { Dialog } from "./compat.js";
import { tl } from "./i18n.js";

const on = (k) => { try { return game.settings.get(MOD, k); } catch { return false; } };
// Opt-out par joueur (réglage compte) : « tout couper » OU un type précis.
// type ∈ {react, bonus, mastery, advantage}.
const _REM_OFF = { react: "remOffReact", bonus: "remOffBonus", mastery: "remOffMastery", advantage: "remOffAdvantage" };
function _muted(type) {
    try {
        if (game.settings.get(MOD, "combatRemindersOff") === true) return true;   // tout coupé
        const k = _REM_OFF[type];
        return k ? game.settings.get(MOD, k) === true : false;
    } catch { return false; }
}
const _log = (...a) => journal.debug(`%c[WM combat]`, "color:#c9a227", ...a);

// ── Réaction déjà utilisée ce round ? (économie : 1 réaction / round) ──────────
// Clé « combat:round » stockée en flag SUR L'ACTEUR → synchronisée entre clients
// (le joueur ciblé pose le flag ; le client de l'attaquant le lit au prompt suivant).
function _reactKey() { const c = game.combat; return c ? `${c.id}:${c.round}` : null; }
function _reactionSpent(actor) {
    const key = _reactKey();
    if (!key) return false;                 // hors combat : pas de limite de round
    try { return actor?.getFlag?.(MOD, "reactSpent") === key; } catch { return false; }
}
function _markReactionSpent(actor) {
    const key = _reactKey();
    if (!key) return;
    try { actor?.setFlag?.(MOD, "reactSpent", key); } catch (e) {}
}

// ── Détection des réactions d'un acteur (items/activités de type "reaction") ──
function reactionItems(actor) {
    const out = [];
    for (const it of (actor?.items ?? [])) {
        let isReaction = false;
        // dnd5e v4 : activités
        const acts = it.system?.activities;
        if (acts) {
            const list = acts.contents ?? (typeof acts === "object" ? Object.values(acts) : []);
            for (const a of list) { if (a?.activation?.type === "reaction") { isReaction = true; break; } }
        }
        // dnd5e v3 : activation directe
        if (!isReaction && it.system?.activation?.type === "reaction") isReaction = true;
        if (isReaction) out.push(it);
    }
    return out;
}

// Utilisateur JOUEUR (non-MJ) propriétaire et connecté d'un acteur.
function ownerUserOf(actor) {
    return (game.users ?? []).find(u => !u.isGM && u.active && actor.testUserPermission?.(u, "OWNER")) ?? null;
}
// MJ de la party de cet utilisateur (flag partyId), connecté.
function partyGmOf(user) {
    const gmId = user?.getFlag?.(MOD, "partyId");
    const gm = gmId ? game.users.get(gmId) : null;
    return (gm && gm.isGM && gm.active) ? gm : null;
}

// Libellé de disponibilité générique : « v/max » pour une capacité à charges,
// « N empl. » pour un sort, rien pour ce qui n'a pas de coût suivi.
function _availLabel(it) {
    const u = it.system?.uses;
    if (u && (u.max ?? 0) > 0) return `${u.value ?? 0}/${u.max}`;
    if (it.type === "spell") { const n = _remainingSlots(it.parent); return `${n} empl.`; }
    return "";
}

// ── Pop-up JOUEUR : « tu peux réagir » (interface avec images) ────────────────
async function showReactionPrompt({ promptId, actorId, attacker, reactionIds }) {
    const clearGm = () => { const gm = partyGmOf(game.user); if (gm) gm.query("westmarch.reactClear", { promptId }).catch(() => {}); };
    // Ce joueur a coupé les rappels de réaction → on ferme la notif du MJ et rien.
    if (_muted("react")) { clearGm(); return; }

    const actor = game.actors.get(actorId);
    if (!actor) { clearGm(); return; }
    const items = (reactionIds ?? []).map(id => actor.items.get(id)).filter(Boolean);
    if (!items.length) { clearGm(); return; }

    const DialogV2 = foundry.applications.api.DialogV2;
    const esc = (s) => String(s ?? "").replace(/"/g, "&quot;");
    const rows = items.map(it => {
        const av = _availLabel(it);
        return `
        <button type="button" class="scwm-react-opt" data-id="${it.id}"
                style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;
                       padding:6px 8px;margin:4px 0;border-radius:6px;cursor:pointer;
                       border:1px solid rgba(90,140,220,0.4);background:rgba(90,140,220,0.10);">
            <img src="${esc(it.img)}" style="width:32px;height:32px;object-fit:cover;border-radius:5px;flex:0 0 auto;">
            <span style="flex:1;font-weight:600;">${esc(it.name)}</span>
            ${av ? `<span style="flex:0 0 auto;font-size:11px;opacity:.8;white-space:nowrap;">${esc(av)}</span>` : ""}
            <i class="fa-solid fa-bolt" style="color:#5a8cdc;"></i>
        </button>`;
    }).join("");

    try {
        await DialogV2.wait({
            window: { title: tl("Réaction possible{0}", attacker ? ` ${tl("— attaqué par {0}", attacker)}` : ""), icon: "fa-solid fa-bolt" },
            position: { width: 400 },
            content: `<div style="display:flex;flex-direction:column;">
                <p style="margin:0 0 6px;">${tl("Une <strong>réaction</strong> est peut-être utile. Choisis :")}</p>
                ${rows}
            </div>`,
            buttons: [{ action: "pass", label: tl("Passer"), icon: '<i class="fa-solid fa-forward"></i>', default: true }],
            rejectClose: false,
            render: (ev, dlg) => {
                const root = dlg?.element ?? ev?.target?.closest?.(".application") ?? document;
                root.querySelectorAll?.(".scwm-react-opt").forEach(b => b.addEventListener("click", async () => {
                    const it = actor.items.get(b.dataset.id);
                    try { await (it?.use?.() ?? it?.roll?.()); } catch (e) { journal.avert(tl("[{0}] usage réaction :", MOD), e); }
                    _markReactionSpent(actor);   // 1 réaction/round : plus de prompt ce round
                    try { dlg?.close?.(); } catch (e) {}
                }));
            }
        });
    } catch (e) {}

    clearGm();   // résolu (choix ou « Passer ») → ferme la notif du MJ de la party
}

// ── Notif MJ : « X réfléchit à une réaction… » (fermée quand le joueur choisit) ──
const _gmDialogs = new Map();
function showGmNotify({ promptId, player, target, attacker }) {
    try {
        const dlg = new Dialog({
            title: tl("Réaction en cours"),
            content: `<p>${tl("<strong>{0}</strong> ({1}) réfléchit à une <strong>réaction</strong>", player ?? "?", target ?? "?")}`
                   + `${attacker ? ` ${tl("— attaqué par {0}", attacker)}` : ""}…</p>`,
            buttons: { ok: { icon: '<i class="fa-solid fa-xmark"></i>', label: tl("Fermer") } },
            default: "ok",
            close: () => _gmDialogs.delete(promptId)
        }, { width: 360 });
        dlg.render(true);
        _gmDialogs.set(promptId, dlg);
    } catch (e) { journal.avert(tl("[{0}] notif MJ réaction :", MOD), e); }
}
function clearGmNotify(promptId) {
    const dlg = _gmDialogs.get(promptId);
    _gmDialogs.delete(promptId);
    if (dlg) { try { dlg.close(); } catch (e) {} }
}

// ── Déclencheur : ciblage réel via Midi-QOL (côté client de l'attaquant) ──────
function onPreAttack(workflow) {
    _log(tl("preAttackRoll reçu — réglage réactions:"), on("enableReactReminder"),
         "| cibles:", workflow?.targets ? [...workflow.targets].length : 0);
    if (!on("enableReactReminder")) return;
    const targets = workflow?.targets ? [...workflow.targets] : [];
    const attacker = workflow?.actor?.name ?? "";
    for (const t of targets) {
        const actor = t?.actor ?? t?.document?.actor;
        if (!actor || actor.type !== "character") continue;
        if (_reactionSpent(actor)) {                 // réaction déjà utilisée ce round → pas de re-prompt
            _log(tl("réaction déjà utilisée ce round pour {0} — prompt ignoré", actor.name));
            continue;
        }
        // Réactions disponibles : on écarte celles à charges épuisées.
        const reacts = reactionItems(actor).filter(it => {
            const u = it.system?.uses;
            return !(u && (u.max ?? 0) > 0 && (u.value ?? 0) <= 0);
        });
        if (!reacts.length) continue;
        const owner = ownerUserOf(actor);
        if (!owner) continue;                       // personne (de connecté) pour réagir

        const promptId = foundry.utils.randomID(12);
        const reactionIds = reacts.map(r => r.id);
        // Pop-up chez le joueur ciblé.
        owner.query("westmarch.reactPrompt", { promptId, actorId: actor.id, attacker, reactionIds }).catch(() => {});
        // Notif chez le MJ de sa party.
        const gm = partyGmOf(owner);
        if (gm) gm.query("westmarch.reactNotify", { promptId, player: owner.name, target: actor.name, attacker }).catch(() => {});
    }
}

// ============================================================
// PHASE 3 — Maîtrises d'arme (weapon mastery, D&D 2024)
// Règle : info perso → chuchoté au joueur ; maîtrise qui demande une
// action/un jet → message PUBLIC avec un bouton que seul le MJ peut cliquer.
// ============================================================
const MASTERY = {
    topple: { label: tl("Topple / Renversement"), trigger: "hit",  gm: true,  act: "save",
              desc: `${tl("La cible doit réussir un jet de <strong>Sauvegarde de Constitution</strong> ou tomber à terre.")}` },
    graze:  { label: tl("Graze / Éraflure"),       trigger: "miss", gm: true,  act: "graze",
              desc: `${tl("Inflige les <strong>dégâts du modificateur</strong> de caractéristique malgré l'échec.")}` },
    cleave: { label: tl("Cleave / Fendoir"),        trigger: "hit",  gm: true,  act: "cleave",
              desc: `${tl("<strong>Attaque supplémentaire</strong> contre une autre créature à 1,50 m.")}` },
    push:   { label: tl("Push / Bousculade"),       trigger: "hit",  gm: true,  act: "note",
              desc: `${tl("<strong>Pousse</strong> la cible de 3 m en ligne droite (déplacement par le MJ).")}` },
    slow:   { label: tl("Slow / Ralentissement"),   trigger: "hit",  gm: true,  act: "slow",
              desc: `${tl("Réduit la <strong>vitesse</strong> de la cible de 3 m jusqu'au début de ton prochain tour.")}` },
    sap:    { label: tl("Sap / Sape"),              trigger: "hit",  gm: true,  act: "sap",
              desc: `${tl("La cible a un <strong>désavantage</strong> à sa prochaine attaque avant ton prochain tour.")}` },
    vex:    { label: tl("Vex / Harcèlement"),       trigger: "hit",  gm: false, act: null,
              desc: `${tl("Tu as l'<strong>avantage</strong> à ta prochaine attaque contre cette cible.")}` },
    nick:   { label: tl("Nick / Estafilade"),       trigger: "hit",  gm: false, act: null,
              desc: `${tl("Tu peux faire une <strong>attaque d'arme légère supplémentaire</strong> dans l'action d'Attaque.")}` },
};

// Détermine hits/miss de façon fiable : crit/fumble d'abord, sinon total
// d'attaque vs CA de la cible, sinon repli sur les sets Midi-QOL.
function resolveHits(workflow) {
    const targets = [...(workflow?.targets ?? [])];
    const atk = Number(workflow?.attackTotal ?? workflow?.attackRoll?.total ?? NaN);
    const crit = workflow?.isCritical === true;
    const fumble = workflow?.isFumble === true;
    const setHit  = workflow?.hitTargets ? new Set([...workflow.hitTargets]) : null;
    const setMiss = workflow?.missedTargets ? new Set([...workflow.missedTargets]) : null;
    const hits = [], missed = [];
    for (const t of targets) {
        const ac = t?.actor?.system?.attributes?.ac?.value;
        let hit = null;
        if (crit) hit = true;
        else if (fumble) hit = false;
        else if (Number.isFinite(atk) && Number.isFinite(ac)) hit = atk >= ac;
        else if (setHit?.has(t)) hit = true;
        else if (setMiss?.has(t)) hit = false;
        if (hit === true) hits.push(t); else if (hit === false) missed.push(t);
    }
    return { hits, missed, atk, crit, fumble };
}

function masteryDc(attacker, item) {
    try {
        const abil = item?.abilityMod ?? item?.system?.ability ?? "str";
        const mod  = attacker.system?.abilities?.[abil]?.mod ?? 0;
        const prof = attacker.system?.attributes?.prof ?? 2;
        return 8 + prof + mod;
    } catch { return 8; }
}
function abilityDamageMod(attacker, item) {
    try {
        const abil = item?.abilityMod ?? item?.system?.ability ?? "str";
        return Math.max(0, attacker.system?.abilities?.[abil]?.mod ?? 0);
    } catch { return 0; }
}

// Cleave : proposé au joueur, 1×/tour. Clé = combat+combattant+round.tour.
const _cleaveTurn = new Map();
function _cleaveKey(attacker) {
    const c = game.combat;
    return c ? `${c.id}:${attacker.id}:${c.round}.${c.turn}` : `noc:${attacker.id}`;
}
async function offerCleave(attacker, item) {
    if (_muted("mastery")) return;                  // ce joueur a coupé les maîtrises
    if (!attacker?.isOwner) return;                 // seul le contrôleur propose
    const key = _cleaveKey(attacker);
    if (_cleaveTurn.get(key)) return;               // déjà proposé ce tour
    _cleaveTurn.set(key, true);
    const DialogV2 = foundry.applications.api.DialogV2;
    let use = false;
    try {
        use = await DialogV2.confirm({
            window: { title: tl("Cleave / Fendoir"), icon: "fa-solid fa-hand-fist" },
            content: `<p>${tl("Utiliser <strong>Cleave</strong> ? Une <strong>attaque supplémentaire</strong> contre une autre créature à 1,50 m (une seule fois par tour).<br><em>Ciblez d'abord la nouvelle créature.</em>")}</p>`,
            rejectClose: false
        });
    } catch { use = false; }
    if (use) { try { await (item.use?.() ?? item.roll?.()); } catch (e) { journal.avert(tl("[{0}] attaque de Cleave :", MOD), e); } }
}

// Construit et poste le(s) message(s) de maîtrise à la fin d'une attaque.
function onAttackComplete(workflow) {
    _log(tl("maîtrise: fin d'attaque reçue — réglage maîtrises:"), on("enableMasteryReminder"),
         "| arme:", workflow?.item?.name, "| mastery:", workflow?.item?.system?.mastery);
    if (!on("enableMasteryReminder")) return;
    const item = workflow?.item;
    const mid  = item?.system?.mastery;
    const m    = mid && MASTERY[mid];
    if (!m) return;

    const attacker = workflow?.actor;
    if (!attacker) return;
    const { hits: hit, missed, atk, crit, fumble } = resolveHits(workflow);
    const all = workflow?.targets ? [...workflow.targets] : [];
    const concern = m.trigger === "miss" ? missed : hit;
    _log(tl("maîtrise"), mid, "— total attaque:", atk, "crit:", crit, "fumble:", fumble,
         "| hits:", hit.length, "| all:", all.length, "| missed:", missed.length, tl("| concernés:"), concern.length);
    if (!concern.length) return;

    // Cleave : PROPOSÉ AU JOUEUR (avant), une seule fois par tour.
    if (mid === "cleave") { offerCleave(attacker, item); return; }

    // Info perso → chuchoté au joueur propriétaire (via son client si c'est lui).
    if (!m.gm) {
        if (_muted("mastery")) return;           // ce joueur a coupé les maîtrises
        const owner = ownerUserOf(attacker);
        ChatMessage.create({
            whisper: owner ? [owner.id] : ChatMessage.getWhisperRecipients("GM").map(u => u.id),
            speaker: { alias: tl("Maîtrise d'arme") },
            content: `<div><strong>${m.label}</strong> — ${attacker.name}<br>${m.desc}</div>`
        });
        return;
    }

    // Maîtrise « action MJ » → un message PUBLIC par cible concernée, avec bouton.
    const dc = masteryDc(attacker, item);
    for (const t of concern) {
        const tActor = t?.actor;
        if (!tActor) continue;
        const btn = m.act === "note" ? "" : `
            <button type="button" class="scwm-mastery-btn"
                    data-act="${m.act}" data-target="${t.document?.uuid ?? ""}"
                    data-attacker="${attacker.uuid}" data-item="${item.id}" data-dc="${dc}"
                    style="margin-top:5px;padding:3px 10px;border-radius:4px;cursor:pointer;">
                <i class="fa-solid fa-dice-d20"></i> ${m.act === "save" ? `Jet CON (DD ${dc})`
                    : m.act === "graze" ? tl("Appliquer dégâts")
                    : m.act === "cleave" ? tl("Attaque de Cleave")
                    : m.act === "slow" ? "Appliquer −3 m"
                    : m.act === "sap" ? tl("Appliquer désavantage") : tl("Faire")} — MJ
            </button>`;
        ChatMessage.create({
            speaker: { alias: tl("Maîtrise d'arme") },
            content: `<div class="scwm-mastery-msg">
                <strong>${m.label}</strong> — ${attacker.name} → <strong>${tActor.name}</strong><br>
                ${m.desc}${btn}
                <div style="font-size:11px;opacity:.7;margin-top:3px;">${m.act === "note" ? tl("À appliquer par le MJ.") : tl("Réservé au MJ.")}</div>
            </div>`
        });
    }
}

// Exécution du bouton (MJ uniquement).
async function _runMasteryAction(btn) {
    if (!game.user.isGM) { ui.notifications?.warn(tl("Réservé au MJ.")); return; }
    const act      = btn.dataset.act;
    const tDoc     = btn.dataset.target ? fromUuidSync(btn.dataset.target) : null;
    const tActor   = tDoc?.actor ?? tDoc;
    const attacker = btn.dataset.attacker ? fromUuidSync(btn.dataset.attacker) : null;
    const dc       = Number(btn.dataset.dc) || 8;
    try {
        if (act === "save") {
            let roll;
            try { roll = await tActor.rollSavingThrow?.({ ability: "con" }); }
            catch { roll = await tActor.rollAbilitySave?.("con"); }
            const total = roll?.total ?? roll?.[0]?.total;
            const fail = Number.isFinite(total) ? total < dc : null;
            if (fail === true) { try { await tActor.toggleStatusEffect?.("prone", { active: true }); } catch {} }
            ChatMessage.create({ speaker: { alias: tl("Maîtrise d'arme") },
                content: `${tl("Topple — {0} : jet CON = <strong>{1}</strong> vs DD {2} → {3}.", tActor.name, total ?? "?", dc, fail === true ? `${tl("<strong>échec, à terre</strong>")}` : fail === false ? tl("réussi") : tl("résultat manuel"))}` });
        } else if (act === "graze") {
            const dmg = abilityDamageMod(attacker, attacker?.items?.get(btn.dataset.item));
            try { await tActor.applyDamage?.(dmg); } catch {}
            ChatMessage.create({ speaker: { alias: tl("Maîtrise d'arme") }, content: tl("Graze — {0} dégâts appliqués à {1}.", dmg, tActor.name) });
        } else if (act === "cleave") {
            const it = attacker?.items?.get(btn.dataset.item);
            try { await (it?.use?.() ?? it?.roll?.()); } catch {}
        } else if (act === "slow") {
            try { await tActor.createEmbeddedDocuments("ActiveEffect", [{
                name: tl("Slow (maîtrise)"), icon: "icons/svg/downgrade.svg",
                duration: { rounds: 1 },
                changes: [{ key: "system.attributes.movement.walk", mode: 2, value: "-10" }]
            }]); } catch {}
            ChatMessage.create({ speaker: { alias: tl("Maîtrise d'arme") }, content: tl("Slow — vitesse de {0} réduite de 3 m.", tActor.name) });
        } else if (act === "sap") {
            try { await tActor.createEmbeddedDocuments("ActiveEffect", [{
                name: tl("Sap (maîtrise)"), icon: "icons/svg/degen.svg",
                duration: { rounds: 1 },
                changes: [{ key: "flags.midi-qol.disadvantage.attack.all", mode: 0, value: "1" }]
            }]); } catch {}
            ChatMessage.create({ speaker: { alias: tl("Maîtrise d'arme") }, content: tl("Sap — {0} : désavantage à sa prochaine attaque.", tActor.name) });
        }
        btn.disabled = true;
        btn.style.opacity = "0.5";
    } catch (e) { journal.avert(tl("[{0}] action de maîtrise :", MOD), e); }
}

// ============================================================
// PHASE 2 — Actions bonus utiles (Smite / Châtiment après un coup)
// Après un coup qui TOUCHE avec une arme, si le PJ a un Smite disponible
// (emplacement de sort ou utilisation), on lui propose de l'utiliser.
// ============================================================
function _hasSpellSlot(actor) {
    const sp = actor?.system?.spells ?? {};
    return Object.values(sp).some(s => (s?.value ?? 0) > 0 && (s?.max ?? 0) > 0);
}
function _smiteAvailable(it, hasSlot) {
    if (it.type === "spell") return hasSlot;                 // sort → besoin d'un emplacement
    const uses = it.system?.uses;
    if (uses && (uses.max ?? 0) > 0) return (uses.value ?? 0) > 0;   // capacité à charges
    return hasSlot;                                          // feature reposant sur les emplacements (Divine Smite)
}
// Nombre total d'emplacements de sort restants (tous niveaux + pacte).
function _remainingSlots(actor) {
    const sp = actor?.system?.spells ?? {};
    let n = 0;
    for (const [k, v] of Object.entries(sp)) {
        if (!/^(spell[1-9]|pact)$/.test(k)) continue;
        n += (v?.value ?? 0);
    }
    return n;
}
// Libellé de disponibilité d'un smite (emplacements pour un sort, utilisations
// pour une capacité à charges).
function _smiteCountLabel(it, actor) {
    if (it.type === "spell") {
        const n = _remainingSlots(actor);
        return `${n} emplacement${n > 1 ? "s" : ""}`;
    }
    const u = it.system?.uses;
    if (u && (u.max ?? 0) > 0) return `${u.value ?? 0}/${u.max} utilisation${u.max > 1 ? "s" : ""}`;
    const n = _remainingSlots(actor);        // feature reposant sur les emplacements (Divine Smite)
    return `${n} emplacement${n > 1 ? "s" : ""}`;
}

// Un sort est retenu s'il est PRÉPARÉ, ou « toujours préparé » (sorts
// additionnels / de serment, dons innés, pacte…).
function _spellUsable(it) {
    const p = it.system?.preparation ?? {};
    const mode = p.mode;
    if (["always", "atwill", "innate", "pact"].includes(mode)) return true;   // toujours dispo
    if (mode === "prepared") return p.prepared === true;                        // préparé coché
    return p.prepared === true;
}
function smiteOptions(actor) {
    const hasSlot = _hasSpellSlot(actor);
    const named = (actor?.items ?? []).filter(it => /smite|ch[aâ]timent/i.test(it.name ?? ""));
    _log(tl("bonus/smite — items « smite » trouvés:"),
         named.map(i => `${i.name}[${i.type}/${i.system?.preparation?.mode ?? "-"}/prep=${i.system?.preparation?.prepared}]`),
         "| emplacement dispo:", hasSlot);
    return named.filter(it => {
        if (it.type === "spell") return _spellUsable(it) && hasSlot;   // préparé (ou toujours) + un emplacement
        return _smiteAvailable(it, hasSlot);                            // feature (charge ou emplacement)
    });
}
async function onBonusReminder(workflow) {
    if (!on("enableBonusReminder") || _muted("bonus")) return;
    const attacker = workflow?.actor;
    const item     = workflow?.item;
    if (!attacker || !item) return;
    const { hits: hit, atk } = resolveHits(workflow);
    _log("bonus/smite — total attaque:", atk, "| hits:", hit.length, "| arme:", item?.name, tl("| propriétaire:"), attacker?.isOwner, "| GM:", game.user.isGM);
    if (!hit.length) return;                                 // Divine Smite = après un coup qui touche
    if (item.type !== "weapon") return;                      // attaque d'arme
    if (!attacker.isOwner) return;                           // pop-up chez le propriétaire du token (joueur OU MJ)
    const opts = smiteOptions(attacker);
    if (!opts.length) { _log(tl("bonus/smite — aucun smite disponible (préparé + slot/charge)")); return; }

    const DialogV2 = foundry.applications.api.DialogV2;
    const esc = (s) => String(s ?? "").replace(/"/g, "&quot;");
    const rows = opts.map(it => `
        <button type="button" class="scwm-smite-opt" data-id="${it.id}"
                style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;
                       padding:6px 8px;margin:4px 0;border-radius:6px;cursor:pointer;
                       border:1px solid rgba(201,162,39,0.35);background:rgba(201,162,39,0.08);">
            <img src="${esc(it.img)}" style="width:32px;height:32px;object-fit:cover;border-radius:5px;flex:0 0 auto;">
            <span style="flex:1;font-weight:600;">${esc(it.name)}</span>
            <span style="flex:0 0 auto;font-size:11px;opacity:.8;white-space:nowrap;">${esc(_smiteCountLabel(it, attacker))}</span>
            <i class="fa-solid fa-fire" style="color:#e67e22;"></i>
        </button>`).join("");
    try {
        await DialogV2.wait({
            window: { title: tl("Action bonus — Châtiment ?"), icon: "fa-solid fa-fire" },
            position: { width: 400 },
            content: `<div style="display:flex;flex-direction:column;">
                <p style="margin:0 0 6px;">${tl("Tu as <strong>touché</strong> ! Utiliser un <strong>Châtiment / Smite</strong> (action bonus) ?")}</p>
                ${rows}
            </div>`,
            buttons: [{ action: "no", label: tl("Non merci"), icon: '<i class="fa-solid fa-xmark"></i>', default: true }],
            rejectClose: false,
            render: (ev, dlg) => {
                const root = dlg?.element ?? ev?.target?.closest?.(".application") ?? document;
                root.querySelectorAll?.(".scwm-smite-opt").forEach(b => b.addEventListener("click", async () => {
                    const it = attacker.items.get(b.dataset.id);
                    try { await (it?.use?.() ?? it?.roll?.()); } catch (e) { journal.avert(`[${MOD}] usage smite :`, e); }
                    try { dlg?.close?.(); } catch (e) {}
                }));
            }
        });
    } catch (e) {}
}

// ============================================================
// PHASE 4 — Rappel avantage / désavantage (chuchoté au joueur au jet d'attaque)
// Simple RAPPEL : ne modifie pas le jet (Midi-QOL/dnd5e calculent déjà « à
// terre » etc.). Basé sur les conditions (statuses) de l'attaquant et de la cible.
// ============================================================
const ADV_TARGET = {   // condition SUR LA CIBLE → avantage pour l'attaquant
    blinded: tl("aveuglée"), paralyzed: tl("paralysée"), petrified: tl("pétrifiée"),
    restrained: tl("entravée"), stunned: tl("étourdie"), unconscious: "inconsciente"
};
const DIS_ATTACKER = { // condition SUR L'ATTAQUANT → désavantage
    blinded: tl("aveuglé"), frightened: tl("effrayé"), poisoned: tl("empoisonné"),
    restrained: tl("entravé"), prone: tl("à terre")
};

function onAdvantageReminder(workflow) {
    if (!on("enableAdvantageReminder") || _muted("advantage")) return;
    const attacker = workflow?.actor;
    const item = workflow?.item;
    if (!attacker) return;
    if (!attacker.isOwner) return;                      // rappel chez le propriétaire du token (joueur OU MJ)

    const at = item?.system?.actionType ?? workflow?.activity?.actionType ?? "";
    const melee = at ? /^m/i.test(at) : null;           // mwak/msak = CaC ; null = inconnu

    const adv = [], dis = [];
    const aStat = attacker.statuses ?? new Set();
    if (aStat.has("invisible")) adv.push(tl("tu es invisible"));
    for (const [id, lbl] of Object.entries(DIS_ATTACKER)) if (aStat.has(id)) dis.push(tl("tu es {0}", lbl));

    for (const t of [...(workflow?.targets ?? [])]) {
        const ta = t?.actor; if (!ta) continue;
        const tStat = ta.statuses ?? new Set();
        for (const [id, lbl] of Object.entries(ADV_TARGET)) if (tStat.has(id)) adv.push(tl("{0} est {1}", ta.name, lbl));
        if (tStat.has("invisible")) dis.push(tl("{0} est invisible", ta.name));
        if (tStat.has("prone")) {
            if (melee === true)      adv.push(tl("{0} est à terre (corps-à-corps)", ta.name));
            else if (melee === false) dis.push(tl("{0} est à terre (à distance)", ta.name));
            else adv.push(tl("{0} est à terre (avantage au CaC, désavantage à distance)", ta.name));
        }
    }

    _log("avantage — adv:", adv.length, tl("| dés:"), dis.length);
    if (!adv.length && !dis.length) return;
    const block = (title, color, arr) => arr.length
        ? `<div><strong style="color:${color};">${title} :</strong> ${arr.join(" · ")}</div>` : "";
    ChatMessage.create({
        whisper: [game.user.id],
        speaker: { alias: tl("Avantage / Désavantage") },
        content: `<div style="font-size:12px;">${block(tl("Avantage"), "#8fd19e", adv)}${block(tl("Désavantage"), "#e58f8f", dis)}</div>`
    });
}

export function CombatRemindersHooks() {
    // API de diagnostic exposée IMMÉDIATEMENT (pas dans "ready") pour être fiable.
    try {
        const mod = game.modules.get(MOD);
        if (mod) mod.api = { ...(mod.api ?? {}), combatBuild: "4.10.0", combatDebug: () => {
            const midi = game.modules.get("midi-qol");
            return {
                build: "4.10.0",
                midiPresent: !!midi, midiActive: !!midi?.active,
                react: on("enableReactReminder"), bonus: on("enableBonusReminder"),
                mastery: on("enableMasteryReminder"), advantage: on("enableAdvantageReminder")
            };
        } };
    } catch (e) { journal.avert(`[${MOD}] api combatDebug :`, e); }

    // Queries (toujours enregistrées : réception des pop-ups / fermetures).
    CONFIG.queries["westmarch.reactPrompt"] = async (data) => { await showReactionPrompt(data); return true; };
    CONFIG.queries["westmarch.reactNotify"] = async (data) => { showGmNotify(data); return true; };
    CONFIG.queries["westmarch.reactClear"]  = async ({ promptId }) => { clearGmNotify(promptId); return true; };

    // Phase 1 — réactions : pre-hook Midi-QOL qui expose déjà les cibles.
    Hooks.on("midi-qol.preAttackRoll", onPreAttack);

    // Phase 4 — avantage/désavantage : rappel avant le jet (cibles connues).
    Hooks.on("midi-qol.preAttackRoll", onAdvantageReminder);

    // Phase 3 — maîtrises : à la FIN du workflow (hit/miss définitivement connus).
    Hooks.on("midi-qol.RollComplete", onAttackComplete);

    // Phase 2 — actions bonus (Smite après un coup) : même hook de fin.
    Hooks.on("midi-qol.RollComplete", onBonusReminder);

    // ---- DIAGNOSTIC : indique au démarrage l'état + trace les hooks Midi-QOL ----
    Hooks.once("ready", () => {
        const midi = game.modules.get("midi-qol");
        _log(tl("init — Midi-QOL présent:"), !!midi, "actif:", !!midi?.active,
             tl("| réglages → réactions:"), on("enableReactReminder"),
             "bonus:", on("enableBonusReminder"),
             tl("maîtrises:"), on("enableMasteryReminder"),
             "avantage:", on("enableAdvantageReminder"));
        if (!midi?.active) _log(tl("⚠️ Midi-QOL n'est PAS actif → aucun rappel ne peut se déclencher."));
        // Trace quels hooks Midi-QOL se déclenchent réellement chez toi.
        for (const h of ["midi-qol.preAttackRoll", "midi-qol.AttackRollComplete",
                         "midi-qol.postAttackRoll", "midi-qol.RollComplete",
                         "midi-qol.preItemRoll", "midi-qol.preambleComplete"]) {
            Hooks.on(h, () => _log(tl("hook Midi-QOL déclenché:"), h));
        }
    });

    // Clic sur les boutons de maîtrise (délégation globale, MJ uniquement).
    document.addEventListener("click", (e) => {
        const btn = e.target?.closest?.(".scwm-mastery-btn");
        if (btn) { e.preventDefault(); _runMasteryAction(btn); }
    });
}
