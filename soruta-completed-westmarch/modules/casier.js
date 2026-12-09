// ============================================================
// casier.js — « Casier de [GM] » : tableau de bord du meneur
//
// Bouton dans la barre WestMarch (GM uniquement) → ouvre un tableau de
// bord avec, à gauche en mode livret, deux onglets :
//   - « Rapports à finaliser » : les brouillons de rapport de session
//     enregistrés (via « Enregistrer pour plus tard » à la clôture) ;
//     éditables (notes) puis clôturables → envoi sur le salon Discord.
//   - « Sessions en cours »    : les expéditions/sessions ouvertes des PJ.
// © 2026 Soruta.
// ============================================================

import { estHorsPrincipale } from "./horsprincipale.js";
import { MOD } from "./const.js";
import { journal } from "./log.js";
import { getExpeditions, formatDate } from "./carnet.js";
import {
    getSessionDrafts, saveSessionDraft, deleteSessionDraft, sendSessionReport, getSessionLog, expeditionSessionCount,
    applyDeferredAward, setSessionLogTags
} from "./session.js";
import {
    getCreationRequests, approveCreation, rejectCreation,
    getPendingActors, validateActor, returnActor,
    getLevelUpRequests, grantLevelUp,
    valeurFicheHtml, budgetDepart,
    getDeletionRequests, approveDeletion, rejectDeletion
} from "./charvalidation.js";
import { downtimeContentHtml, wireDowntime, applyDowntimeFromRoot } from "./tm.js";
import { mondeActif, ongletMondeHtml, cablerOngletMonde } from "./monde.js";
import { extensionsActif, collectGrimoires, ouvrirSuppressionParExtension, itemsDuLivre, analyseLanceurs, ajouterSortsAClasses, LABEL_CLASSE, extensionsCompendiumCreatures } from "./grimoires.js";
import { tl, locale } from "./i18n.js";
import { verifierAdmin } from "./adminpass.js";
import { maxEtoilesSession } from "./starxp.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Brouillons du GM courant (les rapports sont rangés par gmId).
function draftsFor(gmId) {
    return getSessionDrafts().filter(d => d.gmId === gmId)
        .sort((a, b) => (b.dateISO ?? "").localeCompare(a.dateISO ?? ""));
}
function myDrafts() { return draftsFor(game.user.id); }

// Expéditions EN COURS du GM (issues de l'onglet Expédition des fiches),
// regroupées par expédition (nom + date de début). La party actuelle du GM
// sert à marquer "En session" l'expédition qu'il MJ en ce moment.
function gmExpeditions(gmId = game.user.id) {
    // Personnages de la party actuellement menée par ce GM.
    const partyCharIds = new Set(
        (game.users ?? [])
            .filter(u => u.getFlag(MOD, "partyId") === gmId)
            .map(u => u.character?.id)
            .filter(Boolean)
    );

    const groups = new Map();
    for (const actor of game.actors ?? []) {
        if (actor.type !== "character" || estDemo(actor) || estHorsPrincipale(actor)) continue;
        for (const e of getExpeditions(actor)) {
            if (!e.startDate || e.endDate) continue;
            // Uniquement les expéditions dont CE GM est le MJ (tag gmId).
            if (e.gmId !== gmId) continue;
            const key = `${e.name || tl("Expédition")}|${JSON.stringify(e.startDate)}`;
            if (!groups.has(key)) groups.set(key, { name: e.name || tl("Expédition sans nom"), startDate: e.startDate, gmId: e.gmId, startReal: e.startReal ?? null, endReal: null, participants: [] });
            groups.get(key).participants.push({ id: actor.id, name: actor.name });
        }
    }

    const out = [...groups.values()].map(g => ({
        ...g,
        sessions: expeditionSessionCount(g),
        // "En session" = l'expédition dont des participants sont dans la party
        // actuelle du GM (la session qu'il mène en ce moment).
        current: partyCharIds.size > 0 && g.participants.some(p => partyCharIds.has(p.id))
    }));
    out.sort((a, b) => (Number(b.current) - Number(a.current)) || a.name.localeCompare(b.name));
    return out;
}

// Présentation du dashboard (par GM), persistée dans le réglage casierProfiles.
function getPresentation(gmId) {
    const p = game.settings.get(MOD, "casierProfiles");
    return (p && typeof p === "object" && p[gmId]?.presentation) || "";
}
async function setPresentation(gmId, text) {
    const p = foundry.utils.deepClone(game.settings.get(MOD, "casierProfiles") ?? {});
    p[gmId] = { ...(p[gmId] ?? {}), presentation: text };
    await game.settings.set(MOD, "casierProfiles", p);
}

// Valeur numérique comparable d'une date d'expédition (objet calendrier ou nombre).
function dateVal(d) {
    if (d == null) return 0;
    if (typeof d === "number") return d;
    if (typeof d === "object") return (d.year ?? 0) * 10000 + (d.month ?? 0) * 100 + (d.day ?? 0);
    return 0;
}

// Nom du joueur derrière un PJ (createdFor → propriétaire non-MJ → nom du PJ).
function playerOf(actor) {
    const uid = actor.getFlag(MOD, "createdFor");
    const u = uid ? game.users.get(uid) : null;
    if (u) return u.name;
    const owner = game.users.find(x => !x.isGM && actor.testUserPermission?.(x, "OWNER"));
    return owner?.name ?? actor.name;
}

// ============================================================
// Registre des PJ (vue type tableur — inspirée du registre Excel des PJ)
// Colonnes déduites automatiquement des fiches Foundry.
// ============================================================

// Classes du perso : [{ name, ident, sub, subIdent, lvl }] triées par niveau ↓.
// On garde l'IDENTIFIANT (system.identifier) de la classe et de la sous-classe :
// il est indépendant de la langue (« wizard »), contrairement au nom affiché
// qui peut être traduit (« Magicien »). Les statistiques agrègent dessus pour
// ne pas compter la même classe deux fois selon la langue de la fiche.
function charClassList(actor) {
    const classItems = actor.items.filter(i => i.type === "class");
    const subItems   = actor.items.filter(i => i.type === "subclass");
    const findSub = (ci) => {
        const ident = ci.system?.identifier;
        let s = ident ? subItems.find(x => x.system?.classIdentifier === ident) : null;
        if (!s && classItems.length === 1 && subItems.length === 1) s = subItems[0];
        return s ?? null;
    };
    const norm = (v) => String(v ?? "").toLowerCase().trim();
    return classItems
        .map(ci => {
            const s = findSub(ci);
            return {
                name:     ci.name,
                ident:    norm(ci.system?.identifier) || norm(ci.name),
                sub:      s?.name ?? "",
                subIdent: norm(s?.system?.identifier) || norm(s?.name),
                lvl:      ci.system?.levels ?? 0
            };
        })
        .sort((a, b) => (b.lvl || 0) - (a.lvl || 0));
}

// Espèce / race : item « race » en priorité, sinon le champ details.race.
function charRace(actor) {
    const r = actor.items.find(i => i.type === "race");
    if (r) return r.name;
    const d = actor.system?.details?.race;
    if (typeof d === "string" && d.trim()) return d.trim();
    if (d?.name) return d.name;
    return "—";
}

// Une ligne par PJ de joueur (exclut les PNJ et les fiches sans propriétaire joueur).
function rosterRows() {
    const rows = [];
    for (const a of game.actors ?? []) {
        if (a.type !== "character" || !a.hasPlayerOwner || estDemo(a) || estHorsPrincipale(a)) continue;
        const classes = charClassList(a);
        const total = a.system?.details?.level ?? classes.reduce((s, c) => s + (c.lvl || 0), 0);
        rows.push({
            id: a.id, joueur: playerOf(a), perso: a.name,
            classes, multi: classes.length > 1, race: charRace(a), total,
            stock: a.getFlag(MOD, "stock") === true,
            validePar: validePar(a)
        });
    }
    return rows;
}

// Dernier MJ qui a validé la fiche : enregistré à la validation (flag
// validatedBy, depuis la 6.9.4). Pour les fiches validées avant, on le
// retrouve si possible dans le chat : le message « … est validé et
// verrouillé » est envoyé par le MJ qui valide. Sinon « ? ».
function validePar(actor) {
    const v = actor.getFlag(MOD, "validatedBy");
    if (v?.name || v?.id) return { nom: game.users.get(v.id)?.name ?? v.name ?? "?", date: v.date ?? null };
    if (actor.getFlag(MOD, "validated") !== true) return null;
    try {
        const cle = tl("🔒 <strong>{0}</strong> est validé et verrouillé. Vous pouvez jouer normalement ; les changements de construction passeront par le MJ.", actor.name).slice(0, 40 + actor.name.length);
        const msgs = [...(game.messages ?? [])];
        for (let i = msgs.length - 1; i >= 0; i--) {
            const m = msgs[i];
            if (!String(m.content ?? "").includes(cle)) continue;
            const auteur = m.author ?? m.user;
            if (auteur?.isGM) return { nom: auteur.name, date: m.timestamp ? new Date(m.timestamp).toISOString() : null };
        }
    } catch { /* */ }
    return { nom: "?", date: null };
}

// Libellé « Fighter 3 / Wizard 2 » (sans les sous-classes, qui ont leur colonne).
function classesSeules(classes) {
    return classes.length ? classes.map(c => `${c.name} ${c.lvl}`).join(" / ") : "—";
}
function sousClasses(classes) {
    const l = classes.map(c => c.sub).filter(Boolean);
    return l.length ? l.join(" / ") : "—";
}

// Libellé « Fighter (Eldritch Knight) 3 / Wizard (Evocation) 2 ».
function classesLabel(classes) {
    return classes.length
        ? classes.map(c => `${c.name}${c.sub ? ` (${c.sub})` : ""} ${c.lvl}`).join(" / ")
        : "—";
}

// Comptages type « Statistiques » du tableur.
// Classes/sous-classes agrégées par IDENTIFIANT (langue-indépendant) pour éviter
// les doublons « wizard » / « magicien ». Le libellé affiché est le nom le plus
// fréquent rencontré pour cet identifiant (donc la traduction dominante).
function rosterStats(rows) {
    const byRace = {}, byPlayer = {}, byLevel = {};
    let multiCount = 0;

    // key -> { count, names: Map(nomAffiché -> occurrences) }
    const classAgg = new Map();
    const subAgg   = new Map();
    const bump = (map, key, label) => {
        const e = map.get(key) ?? { count: 0, names: new Map() };
        e.count++;
        if (label) e.names.set(label, (e.names.get(label) || 0) + 1);
        map.set(key, e);
    };
    // Convertit une Map d'agrégats en objet { libellé: total } (libellé = le
    // nom le plus fréquent ; les totaux d'un même libellé sont fusionnés).
    const toObj = (map) => {
        const out = {};
        for (const { count, names } of map.values()) {
            const label = [...names.entries()]
                .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fr", { sensitivity: "base" }))[0]?.[0] ?? "—";
            out[label] = (out[label] || 0) + count;
        }
        return out;
    };

    for (const r of rows) {
        if (r.multi) multiCount++;
        byPlayer[r.joueur] = (byPlayer[r.joueur] || 0) + 1;
        byLevel[r.total]   = (byLevel[r.total] || 0) + 1;
        byRace[r.race]     = (byRace[r.race] || 0) + 1;
        for (const c of r.classes) {
            const cKey = c.ident || String(c.name ?? "").toLowerCase().trim();
            bump(classAgg, cKey, c.name);
            if (c.sub) {
                const sKey = `${cKey}|${c.subIdent || String(c.sub).toLowerCase().trim()}`;
                // Libellé « Classe — Sous-classe » avec les noms tels qu'affichés.
                bump(subAgg, sKey, `${c.name} — ${c.sub}`);
            }
        }
    }

    return { byClass: toObj(classAgg), bySub: toObj(subAgg), byRace, byPlayer, byLevel, multiCount,
             nbPerso: rows.length, nbJoueurs: Object.keys(byPlayer).length };
}

// Vue « Disponibilités » : un joueur → ses PJ + nb d'expéditions en cours.
function disposRows() {
    const byPlayer = new Map();
    for (const a of game.actors ?? []) {
        if (a.type !== "character" || !a.hasPlayerOwner) continue;
        const p = playerOf(a);
        if (!byPlayer.has(p)) byPlayer.set(p, { joueur: p, pjs: [], open: new Set() });
        const g = byPlayer.get(p);
        g.pjs.push(a.name);
        for (const e of getExpeditions(a)) {
            if (e.startDate && !e.endDate) g.open.add(`${e.name}|${JSON.stringify(e.startDate)}|${e.gmId || ""}`);
        }
    }
    return [...byPlayer.values()]
        .map(x => ({ joueur: x.joueur, pjs: x.pjs, nb: x.pjs.length, open: x.open.size }))
        .sort((a, b) => a.joueur.localeCompare(b.joueur, "fr", { sensitivity: "base" }));
}

// Activité des joueurs (réutilise la logique d'assiduité : trimestre = 90 j).
const ACTIVE_DAYS = 90;
function playerLastSessionMap() {
    const m = new Map();   // nom joueur -> ISO de la dernière activité
    const bump = (name, iso) => { if (!iso) return; const cur = m.get(name); if (!cur || iso > cur) m.set(name, iso); };
    for (const s of getSessionLog()) {
        for (const p of (s.players ?? [])) {
            const a = game.actors.get(p.actorId);
            bump(a ? playerOf(a) : (p.name ?? "?"), s.dateISO);
        }
    }
    // Repli sur les expéditions clôturées (le journal de sessions peut être vide).
    for (const e of closedExpeditions()) {
        if (!e.endReal) continue;
        for (const id of (e.participants ?? [])) {
            const a = game.actors.get(id);
            bump(a ? playerOf(a) : "?", e.endReal);
        }
    }
    return m;
}
const isPlayerActive = (iso) => !!iso && (Date.now() - new Date(iso).getTime()) <= ACTIVE_DAYS * 86400000;

// ============================================================
// Poids du monde (données + médias) — tous types de documents.
// ============================================================
const fmtBytes = (b) => b >= 1048576 ? (b / 1048576).toFixed(2) + tl(" Mo") : (b / 1024).toFixed(1) + tl(" Ko");

// Extension d'un fichier (« webp », « png »…) à partir de son chemin ou URL,
// sans paramètres ni ancre ; « ? » si le nom n'en a pas.
function extension(src) {
    const nom = String(src ?? "").split(/[?#]/)[0].split("/").pop() ?? "";
    const i = nom.lastIndexOf(".");
    return i > 0 && i < nom.length - 1 ? nom.slice(i + 1).toLowerCase() : "?";
}
// Type MIME renvoyé par le serveur → extension (pour les fichiers sans
// extension dans leur nom : URL de CDN, Forge, liens « ?token=… »).
const MIME_EXT = {
    "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
    "image/svg+xml": "svg", "image/avif": "avif", "image/bmp": "bmp", "image/x-icon": "ico",
    "video/webm": "webm", "video/mp4": "mp4", "video/ogg": "ogv",
    "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/wav": "wav", "audio/x-wav": "wav",
    "audio/webm": "webm", "audio/flac": "flac", "audio/mp4": "m4a", "audio/aac": "aac", "audio/opus": "opus"
};
// Libellés spéciaux (préfixe ~) quand le format reste inconnu.
const FMT_EXTERNE = "~externe", FMT_INTROUVABLE = "~introuvable", FMT_SANS = "~sans extension";
const fmtAffiche = (e) => e?.startsWith?.("~")
    ? `<em>${esc(e === FMT_EXTERNE ? tl("lien externe") : e === FMT_INTROUVABLE ? tl("fichier introuvable") : tl("sans extension"))}</em>`
    : `.${esc(e)}`;
const fmtTexte = (e) => e?.startsWith?.("~")
    ? (e === FMT_EXTERNE ? tl("lien externe") : e === FMT_INTROUVABLE ? tl("fichier introuvable") : tl("sans extension"))
    : `.${e}`;

async function measureWorld() {
    const size = (o) => new Blob([JSON.stringify(o ?? {})]).size;
    const cache = new Map(); let echecs = 0;
    const infos = new Map();   // src -> { mime, ok, status } (réponse du serveur)
    // Format d'un fichier : extension du nom ; sinon type renvoyé par le
    // serveur ; sinon « lien externe », « fichier introuvable » ou « sans extension ».
    const formatDe = (src) => {
        const e = extension(src);
        if (e !== "?") return e;
        const inf = infos.get(src);
        if (inf?.mime && MIME_EXT[inf.mime]) return MIME_EXT[inf.mime];
        if (inf?.mime?.includes("/")) return inf.mime.split("/")[1].replace(/^x-/, "").replace(/\+.*$/, "");
        if (inf && !inf.ok) return FMT_INTROUVABLE;
        try { if (/^https?:/i.test(src) && new URL(src).origin !== window.location.origin) return FMT_EXTERNE; } catch { /* */ }
        return FMT_SANS;
    };

    // File d'attente à concurrence limitée : lancer TOUTES les requêtes HEAD en
    // même temps sature le serveur, qui en laisse tomber quelques-unes au hasard
    // → mesures incomplètes et classement instable d'un run à l'autre. On limite
    // donc le nombre de requêtes simultanées pour des résultats fiables/stables.
    const pLimit = (n) => {
        let active = 0; const queue = [];
        const pump = () => {
            if (active >= n || !queue.length) return;
            active++;
            const { fn, res } = queue.shift();
            Promise.resolve().then(fn).then(res, res).finally(() => { active--; pump(); });
        };
        return (fn) => new Promise((res) => { queue.push({ fn, res }); pump(); });
    };
    const limit = pLimit(6);

    // Une mesure HEAD avec délai d'expiration + un nouvel essai (les erreurs
    // réseau ponctuelles ne faussent plus le total).
    const headSize = async (src) => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 8000);
        try {
            const r = await fetch(src, { method: "HEAD", signal: ctrl.signal });
            infos.set(src, { mime: String(r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase(), ok: r.ok, status: r.status });
            return Number(r.headers.get("content-length")) || 0;
        } finally { clearTimeout(t); }
    };
    const measure = async (src) => {
        try { return await headSize(src); }
        catch { try { return await headSize(src); }   // second essai
                catch { echecs++; return 0; } }
    };

    const fileSize = (src) => {
        if (typeof src !== "string" || !src || src.startsWith("data:")) return Promise.resolve(0);
        if (!cache.has(src)) cache.set(src, limit(() => measure(src)));
        return cache.get(src);
    };

    const items = [];
    // Chemin complet du dossier : « Parent / Sous-dossier / Dossier ».
    const cheminDossier = (f) => {
        if (!f) return "";
        try {
            const anc = [...(f.ancestors ?? [])].reverse().map(x => x.name);
            return [...anc, f.name].filter(Boolean).join(" / ");
        } catch { return f.name ?? ""; }
    };
    // `principal` : le fichier qui « est » le document (fond d'une scène, image
    // d'un acteur…), affiché à part des autres médias (tuiles, objets…).
    const addDoc = async (type, doc, srcs, principal = null) => {
        let data = 0;
        try { data = size(doc.toObject()); } catch (e) {}
        const uniq = [...new Set((srcs ?? []).filter(s => typeof s === "string" && s && !s.startsWith("data:")))];
        const tailles = await Promise.all(uniq.map(fileSize));
        const media = tailles.reduce((a, b) => a + b, 0);
        // Extensions des médias de ce document, avec leur poids (le plus lourd d'abord).
        const parExt = new Map();
        uniq.forEach((src, i) => { const e = formatDe(src); parExt.set(e, (parExt.get(e) ?? 0) + tailles[i]); });
        const princ = (typeof principal === "string" && principal && !principal.startsWith("data:")) ? formatDe(principal) : null;
        const formats = [...parExt.entries()].sort((a, b) => b[1] - a[1]).map(([e]) => e);
        items.push({ type, nom: doc.name ?? tl("(sans nom)"), dossier: doc.chemin ?? cheminDossier(doc.folder), data, media, formats, princ });
    };
    const imgsFromHtml = (html) => {
        const out = [];
        if (typeof html !== "string") return out;
        for (const m of html.matchAll(/<img[^>]+src="([^"]+)"/g)) out.push(m[1]);
        return out;
    };

    const jobs = [];
    for (const s of (game.scenes ?? []))
        jobs.push(addDoc(tl("Scène"), s, [s.background?.src, ...(s.tiles ?? []).map(t => t.texture?.src)], s.background?.src));
    for (const a of (game.actors ?? []))
        jobs.push(addDoc(tl("Acteur"), a, [a.img, a.prototypeToken?.texture?.src, ...(a.items?.map(i => i.img) ?? [])], a.img));
    for (const it of (game.items ?? []))
        jobs.push(addDoc(tl("Objet"), it, [it.img], it.img));
    for (const j of (game.journal ?? [])) {
        const srcs = [];
        for (const p of (j.pages ?? [])) { if (p.src) srcs.push(p.src); srcs.push(...imgsFromHtml(p.text?.content)); }
        jobs.push(addDoc(tl("Journal"), j, srcs));
    }
    for (const t of (game.tables ?? []))
        jobs.push(addDoc(tl("Table"), t, [t.img, ...[...(t.results ?? [])].map(r => r.img)]));
    for (const c of (game.cards ?? [])) {
        const srcs = [c.img];
        for (const cd of (c.cards ?? [])) for (const f of (cd.faces ?? [])) srcs.push(f.img);
        jobs.push(addDoc(tl("Cartes"), c, srcs));
    }
    // Playlists : la playlist compte pour ELLE-MÊME + toutes ses musiques
    // (données + fichiers audio) ; CHAQUE musique apparaît aussi à part, avec
    // pour chemin celui de sa playlist. Dans le résumé par type, seules les
    // musiques comptent (sinon l'audio serait compté deux fois).
    for (const pl of (game.playlists ?? [])) {
        const sons = [...(pl.sounds ?? [])];
        jobs.push(addDoc("Playlist", pl, sons.map(snd => snd.path)));
        const cheminPl = [cheminDossier(pl.folder), pl.name ?? ""].filter(Boolean).join(" / ");
        for (const snd of sons) {
            jobs.push(addDoc(tl("Musique"), { name: snd.name, chemin: cheminPl, toObject: () => snd.toObject() }, [snd.path], snd.path));
        }
    }
    for (const m of (game.macros ?? []))
        jobs.push(addDoc("Macro", m, [m.img]));

    await Promise.all(jobs);

    const byType = new Map();
    for (const it of items) {
        if (it.type === "Playlist") continue;   // déjà comptée via ses musiques
        if (!byType.has(it.type)) byType.set(it.type, { type: it.type, count: 0, data: 0, media: 0 });
        const g = byType.get(it.type); g.count++; g.data += it.data; g.media += it.media;
    }
    const summary = [...byType.values()].sort((a, b) =>
        (b.data + b.media) - (a.data + a.media) || a.type.localeCompare(b.type, "fr"));
    items.sort((a, b) =>
        (b.data + b.media) - (a.data + a.media)
        || (a.type.localeCompare(b.type, "fr"))
        || (a.nom.localeCompare(b.nom, "fr")));

    // Poids par format de fichier : chaque fichier compté UNE fois (même s'il
    // sert à plusieurs documents).
    const parFormat = new Map();
    for (const [src, p] of cache) {
        const taille = await p;
        const e = formatDe(src);
        if (!parFormat.has(e)) parFormat.set(e, { ext: e, count: 0, bytes: 0, exemples: [] });
        const g = parFormat.get(e); g.count++; g.bytes += taille;
        if (g.exemples.length < 8) g.exemples.push(src);
    }
    const formats = [...parFormat.values()].sort((a, b) => b.bytes - a.bytes || a.ext.localeCompare(b.ext));
    return { summary, items, echecs, formats };
}

// Cellule « Format » : le format du fichier principal en gras (fond de la
// scène, image de l'acteur…), puis, en petit, les formats des autres médias
// (tuiles d'une scène, objets d'un acteur…) au survol.
function celluleFormats(m) {
    const autres = (m.formats ?? []).filter(e => e !== m.princ);
    if (!m.princ && !autres.length) return "—";
    const lib = m.type === tl("Scène") ? tl("Fond de la scène")
        : m.type === tl("Musique") ? tl("Fichier audio") : tl("Image principale");
    const bulle = [m.princ ? `${lib} : ${fmtTexte(m.princ)}` : null,
                   autres.length ? tl("Autres médias : {0}", autres.map(fmtTexte).join(" ")) : null].filter(Boolean).join(" — ");
    const tete = m.princ ? `<strong>${fmtAffiche(m.princ)}</strong>` : "";
    const queue = autres.length ? ` <span style="opacity:.55;font-size:.85em;">+${autres.length}</span>` : "";
    return `<span data-tooltip="${esc(bulle)}">${tete || `<span style="opacity:.75;">${autres.map(fmtAffiche).join(" ")}</span>`}${tete ? queue : ""}</span>`;
}

function worldSizeTablesHtml(res) {
    const f = fmtBytes;
    const CAP = 250;
    const shown = res.items.slice(0, CAP);
    const grandData  = res.summary.reduce((s, t) => s + t.data, 0);
    const grandMedia = res.summary.reduce((s, t) => s + t.media, 0);

    const sumRows = res.summary.map(t => `
        <tr>
            <td>${esc(t.type)}</td>
            <td style="text-align:center;">${t.count}</td>
            <td style="text-align:right;">${f(t.data)}</td>
            <td style="text-align:right;">${f(t.media)}</td>
            <td style="text-align:right;font-weight:700;">${f(t.data + t.media)}</td>
        </tr>`).join("");
    const itemRows = shown.map(m => `
        <tr>
            <td>${esc(m.type)}</td>
            <td>${esc(m.nom)}</td>
            <td style="font-size:.9em;opacity:.85;">${esc(m.dossier) || "—"}</td>
            <td style="font-family:var(--font-mono,monospace);font-size:.9em;white-space:nowrap;">${celluleFormats(m)}</td>
            <td style="text-align:right;">${f(m.data)}</td>
            <td style="text-align:right;">${f(m.media)}</td>
            <td style="text-align:right;font-weight:700;">${f(m.data + m.media)}</td>
        </tr>`).join("");
    const totalFmt = (res.formats ?? []).reduce((s, x) => s + x.bytes, 0);
    const fmtRows = (res.formats ?? []).map(x => `
        <tr>
            <td style="font-family:var(--font-mono,monospace);" data-tooltip-html="${esc(`<strong>${esc(tl("Exemples :"))}</strong><br>` + x.exemples.map(esc).join("<br>") + (x.count > x.exemples.length ? `<br>${esc(tl("… et {0} autre(s)", x.count - x.exemples.length))}` : ""))}">${fmtAffiche(x.ext)}</td>
            <td style="text-align:center;">${x.count}</td>
            <td style="text-align:right;">${f(x.bytes)}</td>
            <td style="text-align:right;">${totalFmt ? Math.round(x.bytes * 100 / totalFmt) : 0} %</td>
        </tr>`).join("");
    const warn = res.echecs
        ? `<p style="margin:6px 0 0;color:#e0a13a;font-size:12px;">${tl("<i class=\"fa-solid fa-triangle-exclamation\"></i> {0} média(s) non mesuré(s) (URL externe ou fichier manquant).", res.echecs)}</p>`
        : "";
    const capNote = res.items.length > CAP
        ? `<p style="margin:4px 0 0;font-size:12px;opacity:.7;">${tl("Affichage limité aux {0} éléments les plus lourds (sur {1}).", CAP, res.items.length)}</p>`
        : "";

    return `
        <h3 style="margin:10px 0 4px;">${tl("Résumé par type")}</h3>
        <div class="scwm-scenesize-scroll" style="max-height:30vh;overflow:auto;">
            <table class="scwm-reg-table">
                <thead><tr><th>${tl("Type")}</th><th>${tl("Nb")}</th><th>${tl("Données")}</th><th>${tl("Médias")}</th><th>${tl("Total")}</th></tr></thead>
                <tbody>${sumRows || `<tr><td colspan="5" style="opacity:.6;">${tl("Rien à mesurer.")}</td></tr>`}</tbody>
                <tfoot><tr style="border-top:2px solid rgba(201,162,39,0.4);">
                    <td style="font-weight:700;">${tl("Total")}</td>
                    <td style="text-align:center;">${res.summary.reduce((s, t) => s + t.count, 0)}</td>
                    <td style="text-align:right;">${f(grandData)}</td>
                    <td style="text-align:right;">${f(grandMedia)}</td>
                    <td style="text-align:right;font-weight:700;">${f(grandData + grandMedia)}</td>
                </tr></tfoot>
            </table>
        </div>
        <h3 style="margin:14px 0 4px;">${tl("Par format de fichier")}</h3>
        <p style="margin:0 0 4px;font-size:12px;opacity:.7;">${tl("Chaque fichier n'est compté qu'une fois, même s'il sert à plusieurs documents.")}</p>
        <div class="scwm-scenesize-scroll" style="max-height:24vh;overflow:auto;">
            <table class="scwm-reg-table">
                <thead><tr><th>${tl("Format")}</th><th>${tl("Fichiers")}</th><th>${tl("Poids")}</th><th>${tl("Part")}</th></tr></thead>
                <tbody>${fmtRows || `<tr><td colspan="4" style="opacity:.6;">${tl("Aucun média.")}</td></tr>`}</tbody>
            </table>
        </div>
        <h3 style="margin:14px 0 4px;">${tl("Éléments les plus lourds")}</h3>
        <div class="scwm-scenesize-scroll" style="max-height:40vh;overflow:auto;">
            <table class="scwm-reg-table">
                <thead><tr><th>${tl("Type")}</th><th>${tl("Nom")}</th><th>${tl("Chemin")}</th><th>${tl("Format")}</th><th>${tl("Données")}</th><th>${tl("Médias")}</th><th>${tl("Total")}</th></tr></thead>
                <tbody>${itemRows || `<tr><td colspan="7" style="opacity:.6;">${tl("Rien à afficher.")}</td></tr>`}</tbody>
            </table>
        </div>
        ${capNote}${warn}`;
}

// Fiche de démonstration du tutoriel : jamais comptée (assiduité, registre,
// statistiques). Elle a ses propres expéditions improvisées.
const estDemo = (actor) => actor?.getFlag?.(MOD, "tutorialDemo") === true;

// Expéditions CLÔTURÉES distinctes (regroupées par nom + début + MJ), avec les
// PJ participants. Base de l'assiduité (jamais les connexions).
function closedExpeditions() {
    const map = new Map();
    for (const actor of game.actors ?? []) {
        if (actor.type !== "character" || estDemo(actor) || estHorsPrincipale(actor)) continue;
        for (const e of getExpeditions(actor)) {
            if (!e.startDate || !e.endDate) continue;   // seulement clôturées
            const key = `${e.name || "?"}|${JSON.stringify(e.startDate)}|${e.gmId || ""}`;
            if (!map.has(key)) map.set(key, { name: e.name || tl("Expédition sans nom"), startDate: e.startDate, endDate: e.endDate, gmId: e.gmId || null, startReal: e.startReal ?? null, endReal: e.endReal ?? null, participants: new Set() });
            const g = map.get(key);
            g.participants.add(actor.id);
            if (e.endReal && (!g.endReal || e.endReal > g.endReal)) g.endReal = e.endReal;      // date réelle de clôture
            if (e.startReal && (!g.startReal || e.startReal < g.startReal)) g.startReal = e.startReal; // ouverture
        }
    }
    return [...map.values()]
        .map(x => ({ ...x, participants: [...x.participants] }))
        .sort((a, b) => dateVal(b.endDate) - dateVal(a.endDate));
}

// Date IRL lisible + ancienneté (« il y a X j ») pour juger de l'activité.
function realDateLabel(iso) {
    if (!iso) return "jamais";
    const d = new Date(iso);
    if (isNaN(d)) return "—";
    const days = Math.floor((Date.now() - d.getTime()) / 86400000);
    const ago = days <= 0 ? "aujourd'hui" : days === 1 ? "hier" : tl("il y a {0} j", days);
    return `${d.toLocaleDateString(locale())} (${ago})`;
}

// Barres horizontales (graphique CSS, sans librairie). r.extra = texte à droite.
function barChart(rows, color) {
    if (!rows.length) return `<p class="scwm-casier-empty">${tl("Aucune donnée.")}</p>`;
    const max = Math.max(1, ...rows.map(r => r.value));
    return rows.map(r => `
        <div style="display:flex;align-items:center;gap:8px;margin:3px 0;">
            <span style="flex:0 0 150px;text-align:right;font-size:.85em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.label)}</span>
            <div style="flex:1;background:rgba(255,255,255,.06);border-radius:3px;overflow:hidden;">
                <div style="width:${(r.value / max * 100).toFixed(1)}%;background:${color};height:15px;border-radius:3px;min-width:2px;"></div>
            </div>
            <span style="flex:0 0 28px;font-size:.85em;font-weight:600;">${r.value}</span>
            ${r.extra ? `<span style="flex:0 0 150px;font-size:.78em;opacity:.75;white-space:nowrap;">${esc(r.extra)}</span>` : ""}
        </div>`).join("");
}

// Suivi de tous les GM : leurs expéditions EN COURS (taguées gmId), le nom de
// chacune et les joueurs qui y participent.
function gmTracking() {
    // Regroupe les expéditions ouvertes par GM puis par expédition (nom+date).
    const byGm = new Map();
    for (const actor of game.actors ?? []) {
        if (actor.type !== "character" || estDemo(actor) || estHorsPrincipale(actor)) continue;
        for (const e of getExpeditions(actor)) {
            if (!e.startDate || e.endDate || !e.gmId) continue;
            if (!byGm.has(e.gmId)) byGm.set(e.gmId, new Map());
            const groups = byGm.get(e.gmId);
            const key = `${e.name || tl("Expédition")}|${JSON.stringify(e.startDate)}`;
            if (!groups.has(key)) groups.set(key, { name: e.name || tl("Expédition sans nom"), startDate: e.startDate, gmId: e.gmId, startReal: e.startReal ?? null, endReal: null, participants: [] });
            groups.get(key).participants.push(actor.name);
        }
    }

    return (game.users ?? []).filter(u => u.isGM).map(gm => {
        const exps = (byGm.has(gm.id) ? [...byGm.get(gm.id).values()] : [])
            .map(x => ({ ...x, sessions: expeditionSessionCount(x) }));
        return { id: gm.id, name: gm.name, count: exps.length, exps };
    });
}

class CasierApp extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
        id:       "scwm-casier",
        classes:  ["scwm-casier"],
        window:   { title: tl("Casier"), icon: "fa-solid fa-box-archive", resizable: true },
        position: { width: 760, height: 560 }
    };

    #tab = "dashboard";
    #mondeEtat = { type: "" };   // filtre de l'onglet Monde (conservé entre rendus)
    #selectedId = null;
    #viewGmId = null;   // GM dont on consulte le dashboard depuis « Suivi des GM »

    get title() { return tl("Casier de {0}", game.user.name); }

    async _renderHTML() { return this.#buildHTML(); }
    _replaceHTML(result, content) { content.innerHTML = result; this.#wire(content); }

    // ---- Rendu ----
    #buildHTML() {
        const drafts = myDrafts();

        const cvEnabled = game.settings.get(MOD, "enableCharValidation");
        const cvCount = cvEnabled ? (getCreationRequests().length + getPendingActors().length + getDeletionRequests().length) : 0;
        const tmEnabled = game.settings.get(MOD, "tmEnabled");
        const tmDeclared = tmEnabled
            ? (game.actors?.filter(a => a.type === "character" && a.hasPlayerOwner && a.getFlag(MOD, "tm")?.declared).length ?? 0)
            : 0;

        // Onglets répartis en deux groupes : « Travail » (usage courant du MJ)
        // et « Statistiques » (vues de données / analyse).
        const workTabs = [
            { key: "dashboard",   icon: "fa-gauge-high", label: "Dashboard" },
            { key: "reports",     icon: "fa-scroll",     label: `Rapports${drafts.length ? ` (${drafts.length})` : ""}` },
            { key: "expeditions", icon: "fa-route",      label: tl("Expéditions") },
            ...(tmEnabled ? [{ key: "downtime", icon: "fa-hourglass-half", label: `Temps morts${tmDeclared ? ` (${tmDeclared})` : ""}` }] : []),
            ...(cvEnabled ? [{ key: "validation", icon: "fa-id-card", label: `Validation${cvCount ? ` (${cvCount})` : ""}` }] : []),
            ...(mondeActif() ? [{ key: "monde", icon: "fa-book-atlas", label: tl("Monde") }] : [])
        ];
        const statTabs = [
            { key: "gms",         icon: "fa-users-gear",   label: tl("Suivi des GM") },
            { key: "registre",    icon: "fa-address-book", label: tl("Registre") },
            { key: "stats",       icon: "fa-chart-pie",    label: tl("Statistiques") },
            { key: "dispos",      icon: "fa-user-check",   label: tl("Disponibilités") },
            { key: "attendance",  icon: "fa-chart-column", label: tl("Assiduité") },
            { key: "scenesize",   icon: "fa-hard-drive",   label: tl("Poids du monde") },
            ...(extensionsActif() ? [{ key: "extensions", icon: "fa-book-sparkles", label: tl("Extensions") }] : [])
        ];
        const tabBtn = (t) => `
            <button type="button" class="scwm-casier-tab ${this.#tab === t.key ? "active" : ""}" data-tab="${t.key}">
                <i class="fas ${t.icon}"></i> ${t.label}
            </button>`;
        const tabsHtml = `
            <div class="scwm-casier-tabgroup">${tl("Travail")}</div>
            ${workTabs.map(tabBtn).join("")}
            <div class="scwm-casier-tabgroup">${tl("Statistiques")}</div>
            ${statTabs.map(tabBtn).join("")}`;

        // Liste du livret (colonne gauche) — seulement pour l'onglet Rapports.
        let sideList = "";
        if (this.#tab === "reports") {
            sideList = drafts.length
                ? drafts.map(d => `
                    <div class="scwm-casier-page ${d.id === this.#selectedId ? "active" : ""}" data-draft-id="${esc(d.id)}">
                        <i class="fa-solid fa-scroll"></i>
                        <span class="scwm-casier-page-title">${tl("Rapport — {0}", esc(d.dateDisplay))}</span>
                    </div>`).join("")
                : `<div class="scwm-casier-empty">${tl("Aucun rapport en attente.")}</div>`;
        }

        let detail;
        if (this.#tab === "dashboard")      detail = this.#dashboardDetail(drafts);
        else if (this.#tab === "reports") {
            const draft = drafts.find(d => d.id === this.#selectedId);
            detail = draft ? this.#draftDetail(draft) : `<div class="scwm-casier-placeholder"><i class="fa-solid fa-book-open"></i><p>${tl("Sélectionnez un rapport à finaliser dans le livret.")}</p></div>`;
        }
        else if (this.#tab === "expeditions") detail = this.#expeditionsDetail();
        else if (this.#tab === "downtime")    detail = this.#downtimeDetail();
        else if (this.#tab === "registre")    detail = this.#registreDetail();
        else if (this.#tab === "stats")       detail = this.#statsDetail();
        else if (this.#tab === "dispos")      detail = this.#disposDetail();
        else if (this.#tab === "scenesize")   detail = this.#sceneSizeDetail();
        else if (this.#tab === "attendance")  detail = this.#attendanceDetail();
        else if (this.#tab === "extensions")  detail = this.#extensionsDetail();
        else if (this.#tab === "validation")  detail = this.#validationDetail();
        else if (this.#tab === "monde")       detail = ongletMondeHtml(this.#mondeEtat);
        else                                  detail = this.#gmsDetail();

        return `
            <div class="scwm-casier-body">
                <aside class="scwm-casier-side">
                    <div class="scwm-casier-tabs">${tabsHtml}</div>
                    <div class="scwm-casier-pages">${sideList}</div>
                </aside>
                <section class="scwm-casier-content">${detail}</section>
            </div>`;
    }

    // (Les anciens boutons « Réinitialiser » des onglets Rapports, Assiduité et
    // Expéditions ont été retirés : le ménage se fait uniquement par
    // « Préparer l'ouverture du serveur », dans les réglages, protégé par le
    // mot de passe admin — voir preparerOuverture plus bas.)

    // ---- Onglet Dashboard ----
    #dashboardDetail(drafts) {
        const exps = gmExpeditions();
        return `
            <div class="scwm-casier-detail scwm-casier-dashboard">
                <h2>${tl("<i class=\"fa-solid fa-box-archive\"></i> Casier de {0}", esc(game.user.name))}</h2>
                <p class="scwm-casier-meta">${tl("Tableau de bord du meneur")}</p>

                <div class="scwm-casier-stats">
                    <div class="scwm-casier-stat"><b>${drafts.length}</b><span>${tl("Rapport(s) à finaliser")}</span></div>
                    <div class="scwm-casier-stat"><b>${exps.length}</b><span>${tl("Expédition(s) en cours")}</span></div>
                </div>

                <h3>${tl("Présentation")}</h3>
                <textarea class="scwm-casier-presentation" rows="8"
                    placeholder="${tl("Présentez-vous, vos critères, vos horaires… (visible ici, sauvegardé automatiquement)")}">${esc(getPresentation(game.user.id))}</textarea>
            </div>`;
    }

    // ---- Onglet Expéditions (du GM) ----
    #expeditionsDetail() {
        const exps = gmExpeditions();
        if (!exps.length) return `<div class="scwm-casier-placeholder"><i class="fa-solid fa-route"></i><p>${tl("Aucune expédition en cours.")}</p></div>`;
        return `
            <div class="scwm-casier-detail">
                <h2>${tl("Expéditions en cours")}</h2>
                ${exps.map(x => `
                    <div class="scwm-casier-exp-card ${x.current ? "current" : ""}">
                        <div class="scwm-casier-exp-head">
                            <i class="fa-solid fa-route"></i>
                            <span class="scwm-casier-exp-name">${esc(x.name)}</span>
                            ${x.current ? `<span class="scwm-casier-exp-badge">${tl("En session")}</span>` : ""}
                            <span class="scwm-casier-date">${esc(formatDate(x.startDate))}</span>
                            ${x.sessions != null ? `<span class="scwm-casier-date" style="opacity:.7;">${tl("· {0} session{1}", x.sessions, x.sessions > 1 ? "s" : "")}</span>` : ""}
                        </div>
                        ${x.participants.length ? `<div class="scwm-casier-exp-parts">${x.participants.map(p => esc(p.name)).join(", ")}</div>` : ""}
                    </div>`).join("")}
            </div>`;
    }

    // ---- Onglet Temps morts (panneau embarqué) ----
    #downtimeDetail() {
        return `
            <div class="scwm-casier-detail scwm-casier-downtime">
                <h2>${tl("<i class=\"fa-solid fa-hourglass-half\"></i> Temps morts")}</h2>
                <div class="scwm-tm-embed">${downtimeContentHtml(true)}</div>
                <div class="scwm-casier-actions" style="margin-top:10px;">
                    <button type="button" class="scwm-casier-apply-tm">${tl("<i class=\"fa-solid fa-coins\"></i> Appliquer les gains")}</button>
                </div>
            </div>`;
    }

    // ---- Onglet Validation des personnages ----
    #validationDetail() {
        const reqs = getCreationRequests();
        const pend = getPendingActors();
        const dels = getDeletionRequests();

        const reqRows = reqs.length ? reqs.map(r => `
            <div class="scwm-casier-cv-row" data-cv-user="${esc(r.userId)}">
                <div class="scwm-cv-info">
                    <strong>${esc(r.name || tl("Sans nom"))}</strong> — <em>${esc(r.userName)}</em>
                    ${r.concept ? `<br><small>${esc(r.concept)}</small>` : ""}
                </div>
                <div class="scwm-cv-row-actions">
                    <button type="button" class="scwm-cv-approve" data-user="${esc(r.userId)}">${tl("<i class=\"fa-solid fa-check\"></i> Créer &amp; assigner")}</button>
                    <button type="button" class="scwm-cv-reject" data-user="${esc(r.userId)}">${tl("<i class=\"fa-solid fa-times\"></i> Refuser")}</button>
                </div>
            </div>`).join("") : `<div class="scwm-casier-empty">${tl("Aucune demande de création.")}</div>`;

        const pendRows = pend.length ? pend.map(a => {
            // Dépliant des modifications de montée de niveau (si présentes).
            const changes = Array.isArray(a.changes) ? a.changes : [];
            const changesBlock = (a.kind === "levelup" && changes.length) ? `
                <details class="scwm-cv-changes" style="margin-top:6px;">
                    <summary style="cursor:pointer;opacity:.85;font-size:.9em;">${tl("<i class=\"fa-solid fa-list-check\"></i> Modifications de la fiche ({0})", changes.length)}</summary>
                    <ul style="margin:4px 0 0;padding-left:18px;font-size:.85em;opacity:.9;">${changes.map(c => `<li>${esc(c)}</li>`).join("")}</ul>
                </details>` : "";
            // Valeur de la fiche (créations) : toujours affichée ; le verdict vs
            // budget de départ n'apparaît en plus que si un budget est défini.
            const vact = (a.kind === "creation") ? game.actors.get(a.id) : null;
            const valeurBlock = vact ? valeurFicheHtml(vact) : "";
            return `
            <div class="scwm-casier-cv-row" data-cv-actor="${esc(a.id)}">
                <div class="scwm-cv-info">
                    <strong>${esc(a.name)}</strong> — <em>${esc(a.ownerName)}</em>
                    ${a.kind === "levelup"
                        ? `<span class="scwm-cv-tag scwm-cv-tag-levelup">${tl("<i class=\"fa-solid fa-arrow-up-1-9\"></i> Montée de niveau")}</span>`
                        : `<span class="scwm-cv-tag scwm-cv-tag-creation">${tl("<i class=\"fa-solid fa-user-plus\"></i> Création")}</span>`}
                    ${changesBlock}
                    ${valeurBlock}
                </div>
                <div class="scwm-cv-row-actions">
                    <button type="button" class="scwm-cv-openactor" data-actor="${esc(a.id)}" title="${tl("Ouvrir la fiche")}"><i class="fa-solid fa-user"></i></button>
                    <button type="button" class="scwm-cv-validate" data-actor="${esc(a.id)}">${tl("<i class=\"fa-solid fa-lock\"></i> Valider &amp; verrouiller")}</button>
                    <button type="button" class="scwm-cv-return" data-actor="${esc(a.id)}">${tl("<i class=\"fa-solid fa-rotate-left\"></i> Renvoyer")}</button>
                </div>
            </div>`; }).join("") : `<div class="scwm-casier-empty">${tl("Aucune fiche à valider.")}</div>`;

        const delRows = dels.length ? dels.map(d => `
            <div class="scwm-casier-cv-row" data-cv-del="${esc(d.id)}">
                <div class="scwm-cv-info">
                    <strong>${esc(d.name)}</strong> — <em>${esc(d.ownerName)}</em>
                    <span class="scwm-cv-tag scwm-cv-tag-suppr">${tl("<i class=\"fa-solid fa-trash\"></i> Suppression demandée")}</span>
                </div>
                <div class="scwm-cv-row-actions">
                    <button type="button" class="scwm-cv-openactor" data-actor="${esc(d.id)}" title="${tl("Ouvrir la fiche")}"><i class="fa-solid fa-user"></i></button>
                    <button type="button" class="scwm-cv-delapprove" data-actor="${esc(d.id)}">${tl("<i class=\"fa-solid fa-trash\"></i> Supprimer")}</button>
                    <button type="button" class="scwm-cv-delreject" data-actor="${esc(d.id)}">${tl("<i class=\"fa-solid fa-xmark\"></i> Refuser")}</button>
                </div>
            </div>`).join("") : `<div class="scwm-casier-empty">${tl("Aucune demande de suppression.")}</div>`;

        return `
            <div class="scwm-casier-detail scwm-casier-validation">
                <h2>${tl("<i class=\"fa-solid fa-id-card\"></i> Validation des personnages")}</h2>
                <div class="scwm-casier-cv-section">
                    <h3>${tl("Demandes de création")}</h3>
                    ${reqRows}
                </div>
                <div class="scwm-casier-cv-section">
                    <h3>${tl("Fiches à valider")}</h3>
                    ${pendRows}
                </div>
                <div class="scwm-casier-cv-section">
                    <h3>${tl("Demandes de suppression")}</h3>
                    ${delRows}
                </div>
            </div>`;
    }

    // ---- Onglet Suivi des GM ----
    #gmsDetail() {
        // Si un GM est sélectionné → on affiche uniquement SON dashboard.
        if (this.#viewGmId) return this.#gmDashboardDetail(this.#viewGmId);

        const gms = gmTracking();
        if (!gms.length) return `<div class="scwm-casier-placeholder"><i class="fa-solid fa-users-gear"></i><p>${tl("Aucun GM.")}</p></div>`;
        return `
            <div class="scwm-casier-detail">
                <h2>${tl("Suivi des GM")}</h2>
                ${gms.map(gm => `
                    <div class="scwm-casier-gm-card ${gm.count ? "active" : ""}">
                        <div class="scwm-casier-gm-head">
                            <i class="fa-solid fa-user-shield"></i>
                            <span class="scwm-casier-gm-name scwm-casier-gm-open" data-gm="${esc(gm.id)}" title="${tl("Voir le dashboard de {0}", esc(gm.name))}">${esc(gm.name)}</span>
                            <span class="scwm-casier-gm-badge">${tl("{0} expédition{1}", gm.count, gm.count > 1 ? "s" : "")}</span>
                        </div>
                        ${gm.exps.length
                            ? `<ul class="scwm-casier-gm-exps">${gm.exps.map(e => `
                                <li>
                                    <strong>${esc(e.name)}</strong>
                                    <span class="scwm-casier-date">(${esc(formatDate(e.startDate))})</span>
                                    ${e.sessions != null ? `<span class="scwm-casier-date" style="opacity:.7;">${tl("· {0} session{1}", e.sessions, e.sessions > 1 ? "s" : "")}</span>` : ""}
                                    <div class="scwm-casier-gm-parts">${e.participants.length ? e.participants.map(esc).join(", ") : tl("Aucun joueur")}</div>
                                </li>`).join("")}</ul>`
                            : `<div class="scwm-casier-gm-line" style="opacity:.6;">${tl("Aucune expédition en cours.")}</div>`}
                    </div>`).join("")}
            </div>`;
    }

    // ---- Onglet Assiduité ----
    // Cœur (compteurs, barres, tableau) = EXPÉDITIONS clôturées.
    // Activité (joueurs/MJ actifs + date de dernière activité) = SESSIONS.
    // Chaque expédition affiche (N sessions) = sessions du même MJ dans sa période.
    #attendanceDetail() {
        const list = closedExpeditions();
        const sessions = getSessionLog();

        // Dernière SESSION (date réelle) par joueur et par MJ → mesure d'activité.
        const sessPlayerLast = new Map();   // nom joueur -> ISO
        const sessGmLast     = new Map();   // nom MJ     -> ISO
        const keepMax = (m, k, iso) => { if (!iso) return; const cur = m.get(k); if (!cur || iso > cur) m.set(k, iso); };
        for (const s of sessions) {
            const gmName = s.gmName || (s.gmId ? (game.users.get(s.gmId)?.name ?? "MJ inconnu") : "MJ inconnu");
            keepMax(sessGmLast, gmName, s.dateISO);
            for (const p of (s.players ?? [])) {
                const a = game.actors.get(p.actorId);
                if (estDemo(a) || estHorsPrincipale(a)) continue;   // PJ tutoriel / campagne secondaire : ignoré
                keepMax(sessPlayerLast, a ? playerOf(a) : (p.name ?? "?"), s.dateISO);
            }
        }
        // Repli : si le JOURNAL DE SESSIONS (bouton « Clore la session ») est
        // vide pour un joueur/MJ, on utilise la date réelle de clôture des
        // EXPÉDITIONS auxquelles il a participé — sinon on afficherait « jamais »
        // alors qu'il a bien joué (les deux sources sont indépendantes).
        for (const e of list) {
            if (!e.endReal) continue;
            if (e.gmId) keepMax(sessGmLast, game.users.get(e.gmId)?.name ?? "MJ inconnu", e.endReal);
            for (const id of (e.participants ?? [])) {
                const a = game.actors.get(id);
                keepMax(sessPlayerLast, a ? playerOf(a) : "?", e.endReal);
            }
        }
        if (!list.length) {
            return `<div class="scwm-casier-placeholder"><i class="fa-solid fa-chart-column"></i>
                <p>${tl("Aucune expédition clôturée pour l'instant. L'assiduité se calcule sur les expéditions terminées.")}</p></div>`;
        }

        // Agrégats EXPÉDITIONS (par joueur / par MJ).
        const players = new Map();   // nom joueur -> count
        const gms     = new Map();   // nom MJ     -> { count, parts }
        for (const e of list) {
            const gmName = e.gmId ? (game.users.get(e.gmId)?.name ?? "MJ inconnu") : tl("— (sans MJ)");
            if (!gms.has(gmName)) gms.set(gmName, { count: 0, parts: 0 });
            const g = gms.get(gmName); g.count++; g.parts += e.participants.length;

            const pn = new Set(e.participants.map(id => { const a = game.actors.get(id); return a ? playerOf(a) : null; }).filter(Boolean));
            for (const name of pn) players.set(name, (players.get(name) ?? 0) + 1);
        }

        // Barres : valeur = nb d'expéditions ; date à droite = dernière SESSION (activité).
        const playerRows = [...players.entries()].map(([label, count]) => ({ label, value: count, extra: realDateLabel(sessPlayerLast.get(label)) })).sort((a, b) => b.value - a.value);
        const gmRows     = [...gms.entries()].map(([label, g]) => ({ label, value: g.count, parts: g.parts, extra: realDateLabel(sessGmLast.get(label)) })).sort((a, b) => b.value - a.value);

        // « Actifs » (trimestre = 90 j) : basé sur la dernière SESSION.
        const ACTIVE_DAYS = 90;
        const isRecent = (iso) => iso && (Date.now() - new Date(iso).getTime()) <= ACTIVE_DAYS * 86400000;
        const totalExp = list.length;
        const totalPlayers = [...sessPlayerLast.values()].filter(isRecent).length;
        const totalGms = [...sessGmLast.entries()].filter(([k, iso]) => !k.startsWith("—") && isRecent(iso)).length;

        // Tableau des expéditions (40 plus récentes) avec (N sessions).
        const expRows = list.slice(0, 40).map(e => {
            const ns = expeditionSessionCount(e);
            return `
            <tr>
                <td>${esc(e.name)}${ns != null ? ` <span style="opacity:.65;">${tl("({0} session{1})", ns, ns > 1 ? "s" : "")}</span>` : ""}</td>
                <td>${esc(formatDate(e.endDate))}</td>
                <td style="font-size:.85em;opacity:.8;">${esc(e.endReal ? new Date(e.endReal).toLocaleDateString(locale()) : "—")}</td>
                <td>${esc(e.gmId ? (game.users.get(e.gmId)?.name ?? "?") : "—")}</td>
                <td style="font-size:.85em;">${e.participants.map(id => esc(game.actors.get(id)?.name ?? "?")).join(", ") || "—"}</td>
            </tr>`;
        }).join("");

        const card = (n, l) => `<div style="flex:1;background:var(--scwm-panel,rgba(255,255,255,.05));border-radius:8px;padding:8px 10px;text-align:center;">
            <div style="font-size:1.5em;font-weight:700;">${n}</div><div style="font-size:.8em;opacity:.7;">${l}</div></div>`;

        return `
            <div class="scwm-casier-detail scwm-casier-attendance" style="overflow:auto;">
                <h2>${tl("<i class=\"fa-solid fa-chart-column\"></i> Assiduité")}</h2>
                <div style="display:flex;gap:10px;margin:0 0 14px;">
                    ${card(totalExp, tl("expéditions clôturées"))}
                    ${card(totalPlayers, tl("joueurs actifs (trimestre)"))}
                    ${card(totalGms, "MJ actifs (trimestre)")}
                </div>

                <div class="scwm-casier-cv-section">
                    <h3>${tl("Expéditions par joueur")} <span style="font-weight:400;font-size:.75em;opacity:.7;">${tl("(nombre · dernière session jouée)")}</span></h3>
                    ${barChart(playerRows, "#8fd19e")}
                </div>

                <div class="scwm-casier-cv-section">
                    <h3>${tl("Expéditions menées par MJ")} <span style="font-weight:400;font-size:.75em;opacity:.7;">${tl("(nombre · dernière session menée)")}</span></h3>
                    ${barChart(gmRows, "#c9a227")}
                    <div style="font-size:.8em;opacity:.7;margin-top:4px;">${gmRows.map(g => `${esc(g.label)} : ${g.parts} participation(s)`).join(" · ")}</div>
                </div>

                <div class="scwm-casier-cv-section">
                    <h3>${tl("Expéditions clôturées (récentes)")}</h3>
                    <table style="width:100%;border-collapse:collapse;font-size:.9em;">
                        <thead><tr style="text-align:left;border-bottom:1px solid rgba(255,255,255,.15);">
                            <th style="padding:3px 4px;">${tl("Expédition")}</th><th style="padding:3px 4px;">${tl("Fin (IG)")}</th><th style="padding:3px 4px;">${tl("Clôturée (IRL)")}</th><th style="padding:3px 4px;">MJ</th><th style="padding:3px 4px;">${tl("Participants")}</th>
                        </tr></thead>
                        <tbody>${expRows}</tbody>
                    </table>
                </div>
            </div>`;
    }

    // Dashboard d'un GM donné, consulté depuis « Suivi des GM » (uniquement le
    // dashboard). Éditable si c'est le sien, en lecture seule sinon.
    #gmDashboardDetail(gmId) {
        const gm     = game.users?.get(gmId);
        const name   = gm?.name ?? "GM";
        const drafts = draftsFor(gmId);
        const exps   = gmExpeditions(gmId);
        const isSelf = gmId === game.user.id;
        const pres   = getPresentation(gmId);
        const presHtml = isSelf
            ? `<textarea class="scwm-casier-presentation" rows="8"
                    placeholder="Présentez-vous, vos critères, vos horaires… (visible ici, sauvegardé automatiquement)">${esc(pres)}</textarea>`
            : (pres
                ? `<div class="scwm-casier-presentation-view">${esc(pres).replace(/\n/g, "<br>")}</div>`
                : `<div class="scwm-casier-empty">${tl("Aucune présentation renseignée.")}</div>`);
        return `
            <div class="scwm-casier-detail scwm-casier-dashboard">
                <button type="button" class="scwm-casier-gm-back">${tl("<i class=\"fa-solid fa-arrow-left\"></i> Retour au suivi des GM")}</button>
                <h2>${tl("<i class=\"fa-solid fa-box-archive\"></i> Casier de {0}", esc(name))}</h2>
                <p class="scwm-casier-meta">${tl("Tableau de bord du meneur{0}", isSelf ? "" : " — lecture seule")}</p>

                <div class="scwm-casier-stats">
                    <div class="scwm-casier-stat"><b>${drafts.length}</b><span>${tl("Rapport(s) à finaliser")}</span></div>
                    <div class="scwm-casier-stat"><b>${exps.length}</b><span>${tl("Expédition(s) en cours")}</span></div>
                </div>

                <h3>${tl("Présentation")}</h3>
                ${presHtml}
            </div>`;
    }

    #draftDetail(d) {
        const players = (d.players ?? []).map(p => {
            let l = `<strong>${esc(p.name)}</strong> — XP ${p.xpBefore} → ${p.xpAfter}`;
            if (p.xpGained > 0) l += ` (+${p.xpGained})`;
            if (p.levelUp)      l += ` ${tl("⬆ <em>Niveau {0}</em>", p.levelAfter)}`;
            return `<li>${l}</li>`;
        }).join("") || "<li>—</li>";

        const enemies = (d.combatants ?? []).map(e => `<li>${esc(e.name)}${e.cr != null ? ` — CR ${esc(e.cr)}` : ""}</li>`).join("");
        const npcs    = (d.npcs ?? []).map(n => `<li>${esc(n.name)}</li>`).join("");
        const items   = (d.items ?? []).map(i => `<li><strong>${esc(i.playerName)}</strong> — ${esc(i.itemName)}</li>`).join("");

        return `
            <div class="scwm-casier-detail" data-draft-id="${esc(d.id)}">
                <h2>${tl("Rapport de session — {0}", esc(d.dateDisplay))}</h2>
                <p class="scwm-casier-meta">${tl("Meneur : {0}", esc(d.gmName))}</p>

                <h3>${tl("Joueurs")}</h3>
                <ul class="scwm-casier-players">${players}</ul>

                ${this.#tagEditorHtml(d)}

                ${this.#awardEditorHtml(d)}

                ${enemies ? `<h3>${tl("Ennemis rencontrés")}</h3><ul>${enemies}</ul>` : ""}
                ${npcs    ? `<h3>${tl("PNJ rencontrés")}</h3><ul>${npcs}</ul>` : ""}
                ${items   ? `<h3>${tl("Objets récupérés")}</h3><ul>${items}</ul>` : ""}

                <h3>${tl("Notes de session")}</h3>
                <textarea class="scwm-casier-notes" rows="7" placeholder="${tl("Rédigez ou complétez le compte-rendu…")}">${esc(d.notes ?? "")}</textarea>

                <div class="scwm-casier-actions">
                    <button type="button" class="scwm-casier-send">${tl("<i class=\"fa-solid fa-paper-plane\"></i> Clôturer &amp; envoyer sur Discord")}</button>
                    <button type="button" class="scwm-casier-delete">${tl("<i class=\"fa-solid fa-trash\"></i> Supprimer")}</button>
                </div>
            </div>`;
    }

    // Éditeur de l'attribution EN ATTENTE (appliquée seulement à l'envoi).
    #awardEditorHtml(d) {
        const aw = d.pendingAward;
        if (!aw) return "";
        if (aw.type === "stars") {
            // Le maximum suit le réglage, sans jamais cacher une valeur déjà choisie.
            const max = Math.max(maxEtoilesSession(), aw.n || 1);
            const n = Math.max(1, Math.min(max, aw.n || 1));
            const stars = Array.from({ length: max }, (_, i) => i + 1).map(i =>
                `<button type="button" class="scwm-casier-star" data-n="${i}"
                    style="background:none;border:none;cursor:pointer;font-size:24px;line-height:1;padding:0 2px;color:${i <= n ? "#e6be3c" : "#888"};">★</button>`
            ).join("");
            return `
                <h3>${tl("<i class=\"fa-solid fa-hourglass-half\"></i> Étoiles à attribuer (en attente d'envoi)")}</h3>
                <div class="scwm-casier-award" data-type="stars" style="display:flex;align-items:center;flex-wrap:wrap;gap:6px;">
                    ${stars}<span class="scwm-casier-star-count" style="margin-left:8px;font-weight:600;">${tl("{0} étoile{1}", n, n > 1 ? "s" : "")}</span>
                </div>
                <p style="opacity:.7;font-size:.85em;margin:2px 0 0;">${tl("Attribuées à toute la party au moment de l'envoi du rapport.")}</p>`;
        }
        // XP : un champ par PJ.
        const ids = aw.actorIds ?? Object.keys(aw.perActor ?? {});
        const rows = ids.map(id => {
            const name = game.actors.get(id)?.name ?? id;
            const gain = aw.perActor?.[id] ?? 0;
            return `<div style="display:flex;align-items:center;gap:8px;margin:3px 0;">
                <label style="flex:1;">${esc(name)}</label>
                <input type="number" min="0" step="1" class="scwm-casier-xp" data-actor-id="${esc(id)}" value="${gain}" style="width:90px;">
            </div>`;
        }).join("") || "<p>—</p>";
        return `
            <h3>${tl("<i class=\"fa-solid fa-hourglass-half\"></i> XP à attribuer (en attente d'envoi)")}</h3>
            <div class="scwm-casier-award" data-type="xp">${rows}</div>
            <p style="opacity:.7;font-size:.85em;margin:2px 0 0;">${tl("Appliquée au moment de l'envoi du rapport.")}</p>`;
    }

    // Éditeur des intrigues (tags) d'un rapport — partagées (réglages) + perso MJ.
    #tagEditorHtml(d) {
        const world = (game.settings.get(MOD, "sessionTags") || []).filter(Boolean);
        const perso = (game.settings.get(MOD, "sessionTagsPersonal") || []).filter(Boolean);
        const sel = new Set(d.tags ?? []);
        // Tags posés sur le rapport mais absents des deux listes → restent visibles.
        const extra = (d.tags ?? []).filter(t => !world.includes(t) && !perso.includes(t));
        const chip = (t) => `
            <label class="scwm-casier-tagchip" style="display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border:1px solid rgba(154,123,30,0.5);border-radius:12px;cursor:pointer;font-size:.9em;${sel.has(t) ? "background:rgba(154,123,30,0.18);" : ""}">
                <input type="checkbox" class="scwm-casier-tag" value="${esc(t)}" ${sel.has(t) ? "checked" : ""}> ${esc(t)}
            </label>`;
        const persoAll = [...perso, ...extra];
        return `<h3>${tl("<i class=\"fa-solid fa-puzzle-piece\"></i> Intrigues liées")}</h3>
            ${world.length ? `<div class="scwm-casier-tags" style="display:flex;flex-wrap:wrap;gap:6px;">${world.map(chip).join("")}</div>` : ""}
            <div style="font-size:.85em;opacity:.7;margin:6px 0 2px;">${tl("Mes intrigues (perso)")}</div>
            <div class="scwm-casier-tags scwm-casier-tags-perso" style="display:flex;flex-wrap:wrap;gap:6px;">${persoAll.map(chip).join("") || "<span style='opacity:.5;font-size:.85em;'>—</span>"}</div>
            <div style="display:flex;gap:4px;margin-top:6px;max-width:340px;">
                <input type="text" class="scwm-casier-newtag" placeholder="${tl("Nouvelle intrigue perso…")}" style="flex:1 1 auto;min-width:0;">
                <button type="button" class="scwm-casier-addtag" style="flex:0 0 auto;padding:2px 10px;border-radius:4px;cursor:pointer;border:1px solid rgba(201,162,39,0.4);background:rgba(201,162,39,0.12);color:#c9a227;">${tl("<i class=\"fa-solid fa-plus\"></i> Ajouter")}</button>
            </div>`;
    }

    // ---- Onglet Registre des personnages ----
    #registreDetail() {
        const lastMap = playerLastSessionMap();
        const rows = rosterRows()
            .sort((a, b) => a.joueur.localeCompare(b.joueur, "fr", { sensitivity: "base" })
                         || a.perso.localeCompare(b.perso, "fr", { sensitivity: "base" }));
        const body = rows.map(r => {
            const iso = lastMap.get(r.joueur);
            const inactive = !isPlayerActive(iso);
            const title = inactive ? tl("Joueur inactif — dernière session : {0}", realDateLabel(iso)) : "";
            return `
            <tr class="scwm-reg-row scwm-reg-clickable${inactive ? " scwm-reg-inactive" : ""}"
                data-actor="${r.id}" title="${esc(title)}"
                data-joueur="${esc(r.joueur)}" data-perso="${esc(r.perso)}"
                data-classe="${esc(r.classes[0]?.name ?? "")}" data-race="${esc(r.race)}"
                data-total="${r.total}">
                <td>${esc(r.joueur)}${inactive ? ' <i class="fa-solid fa-moon" title="Inactif ce trimestre"></i>' : ""}</td>
                <td>${esc(r.perso)}</td>
                <td>${esc(classesSeules(r.classes))}</td>
                <td>${esc(sousClasses(r.classes))}</td>
                <td>${esc(r.race)}</td>
                <td style="text-align:center;">${r.total}</td>
                <td style="text-align:center;">${r.stock
                    ? `<span class="scwm-reg-etat scwm-reg-stock"><i class="fa-solid fa-box-archive"></i> ${tl("En stock")}</span>`
                    : `<span class="scwm-reg-etat scwm-reg-joue"><i class="fa-solid fa-dice-d20"></i> ${tl("Joué")}</span>`}</td>
                <td${r.validePar?.date ? ` title="${esc(tl("Validé le {0}", new Date(r.validePar.date).toLocaleDateString(locale())))}"` : ""}>${r.validePar ? esc(r.validePar.nom) : `<span style="opacity:.55;">${tl("non validé")}</span>`}</td>
            </tr>`;
        }).join("");
        return `
            <div class="scwm-casier-detail">
                <h2>${tl("<i class=\"fa-solid fa-address-book\"></i> Registre des personnages")}</h2>
                <div class="scwm-reg-toolbar">
                    <input type="text" class="scwm-reg-filter" placeholder="${tl("Filtrer (joueur, perso, classe, sous-classe, espèce, état, MJ)…")}">
                    <span class="scwm-reg-count">${rows.length} PJ</span>
                    <button type="button" class="scwm-reg-csv">${tl("<i class=\"fa-solid fa-file-csv\"></i> Export CSV")}</button>
                </div>
                <p class="scwm-reg-legend">${tl("<i class=\"fa-solid fa-moon\"></i> joueur inactif (aucune session depuis {0} j) · clic sur une ligne = ouvrir la fiche", ACTIVE_DAYS)}</p>
                <table class="scwm-reg-table">
                    <thead><tr>
                        <th class="scwm-reg-sort" data-col="0" data-type="txt">${tl("Joueur")}</th>
                        <th class="scwm-reg-sort" data-col="1" data-type="txt">${tl("Perso")}</th>
                        <th class="scwm-reg-sort" data-col="2" data-type="txt">${tl("Classe(s)")}</th>
                        <th class="scwm-reg-sort" data-col="3" data-type="txt">${tl("Sous-classe(s)")}</th>
                        <th class="scwm-reg-sort" data-col="4" data-type="txt">${tl("Espèce")}</th>
                        <th class="scwm-reg-sort" data-col="5" data-type="num">${tl("Niv")}</th>
                        <th class="scwm-reg-sort" data-col="6" data-type="txt">${tl("État")}</th>
                        <th class="scwm-reg-sort" data-col="7" data-type="txt" title="${tl("Dernier MJ qui a validé la fiche")}">${tl("Validé par")}</th>
                    </tr></thead>
                    <tbody>${body || `<tr><td colspan="8" style="opacity:.6;">${tl("Aucun PJ.")}</td></tr>`}</tbody>
                </table>
            </div>`;
    }

    // ---- Onglet Statistiques ----
    #statsDetail() {
        const st = rosterStats(rosterRows());
        // Pourcentage = part dans le TOTAL DE LA CATÉGORIE (somme de la table) :
        // chaque table fait 100 %.
        const pct = (v, total) => {
            if (!total) return "—";
            const p = 100 * v / total;
            return `${p < 10 && p % 1 ? p.toFixed(1).replace(".", locale().startsWith("fr") ? "," : ".") : Math.round(p)} %`;
        };
        const countTable = (title, obj, numericKey = false) => {
            const entries = Object.entries(obj);
            const total = entries.reduce((n, [, v]) => n + (Number(v) || 0), 0);
            entries.sort((a, b) => numericKey ? (Number(a[0]) - Number(b[0]))
                                              : (b[1] - a[1] || a[0].localeCompare(b[0], "fr", { sensitivity: "base" })));
            // ~10 lignes visibles au maximum, le reste défile.
            const scroll = entries.length > 10
                ? ' style="max-height:calc(10 * 2em);overflow-y:auto;"' : "";
            return `<div class="scwm-stat-block">
                <h3>${title}</h3>
                <div class="scwm-stat-scroll"${scroll}>
                    <table class="scwm-reg-table"><tbody>
                        ${entries.map(([k, v]) => `<tr><td>${esc(String(k))}</td><td style="text-align:right;">${v}</td><td style="text-align:right;width:4.5em;opacity:.75;">${pct(v, total)}</td></tr>`).join("")
                            || `<tr><td style="opacity:.6;">—</td></tr>`}
                    </tbody></table>
                </div>
            </div>`;
        };
        return `
            <div class="scwm-casier-detail">
                <h2>${tl("<i class=\"fa-solid fa-chart-pie\"></i> Statistiques")}</h2>
                <div class="scwm-casier-stats">
                    <div class="scwm-casier-stat"><b>${st.nbJoueurs}</b><span>${tl("Joueur(s)")}</span></div>
                    <div class="scwm-casier-stat"><b>${st.nbPerso}</b><span>${tl("Personnage(s)")}</span></div>
                    <div class="scwm-casier-stat"><b>${st.multiCount}</b><span>${tl("Multiclassé(s)")}</span></div>
                </div>
                <div class="scwm-stat-grid">
                    ${countTable(tl("Par classe"), st.byClass)}
                    ${countTable(tl("Par sous-classe"), st.bySub)}
                    ${countTable(tl("Par espèce"), st.byRace)}
                    ${countTable(tl("Par joueur"), st.byPlayer)}
                    ${countTable(tl("Distribution des niveaux"), st.byLevel, true)}
                </div>
            </div>`;
    }

    // ---- Onglet Disponibilités ----
    #disposDetail() {
        const lastMap = playerLastSessionMap();
        const rows = disposRows();
        const body = rows.map(r => {
            const iso = lastMap.get(r.joueur);
            const inactive = !isPlayerActive(iso);
            return `
            <tr class="${inactive ? "scwm-reg-inactive" : ""}"
                title="${inactive ? esc(tl("Joueur inactif — dernière session : {0}", realDateLabel(iso))) : ""}">
                <td>${esc(r.joueur)}${inactive ? ' <i class="fa-solid fa-moon" title="Inactif ce trimestre"></i>' : ""}</td>
                <td>${esc(r.pjs.join(", ")) || "—"}</td>
                <td style="text-align:center;">${r.nb}</td>
                <td style="text-align:center;">${r.open || ""}</td>
                <td style="white-space:nowrap;">${esc(realDateLabel(iso))}</td>
            </tr>`;
        }).join("");
        return `
            <div class="scwm-casier-detail">
                <h2>${tl("<i class=\"fa-solid fa-user-check\"></i> Disponibilités des joueurs")}</h2>
                <p class="scwm-reg-legend">${tl("<i class=\"fa-solid fa-moon\"></i> joueur inactif (aucune session depuis {0} j)", ACTIVE_DAYS)}</p>
                <table class="scwm-reg-table">
                    <thead><tr>
                        <th>${tl("Joueur")}</th><th>${tl("PJ")}</th><th>${tl("Nb PJ")}</th><th>${tl("Expé. en cours")}</th><th>${tl("Dernière session")}</th>
                    </tr></thead>
                    <tbody>${body || `<tr><td colspan="5" style="opacity:.6;">${tl("Aucun joueur.")}</td></tr>`}</tbody>
                </table>
            </div>`;
    }

    // ---- Onglet Poids du monde ----
    #sceneSizeDetail() {
        return `
            <div class="scwm-casier-detail">
                <h2>${tl("<i class=\"fa-solid fa-hard-drive\"></i> Poids du monde")}</h2>
                <div class="scwm-reg-toolbar">
                    <span style="flex:1;font-size:.85em;color:#9a8b70;">
                        ${tl("Poids des documents (données) + de leurs médias (images, audio), tous types confondus :\n                        scènes, acteurs, objets, journaux, tables, cartes, playlists, macros. Le plus lourd d'abord.")}
                    </span>
                    <button type="button" class="scwm-scenesize-calc">${tl("<i class=\"fa-solid fa-rotate\"></i> Recalculer")}</button>
                </div>
                <div class="scwm-scenesize-out">
                    <p style="opacity:.7;">${tl("<i class=\"fa-solid fa-spinner fa-spin\"></i> Calcul en cours…")}</p>
                </div>
            </div>`;
    }

    // ---- Onglet Extensions ----
    #extensionsDetail() {
        const data = collectGrimoires();
        if (!data.ok) {
            return `
            <div class="scwm-casier-detail scwm-grim">
                <h2>${tl("<i class=\"fa-solid fa-book-sparkles\"></i> Extensions")}</h2>
                <p class="scwm-casier-empty">${tl("Aucun dossier joueurs défini (Réglages → Dossiers & Compendiums → « Dossier des PJ »).")}</p>
            </div>`;
        }
        const n = (v) => v || "";
        const books = Object.entries(data.books)
            .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0], "fr", { sensitivity: "base" }));

        const globalRows = books.map(([b, c]) => `
            <tr>
                <td style="text-align:center;">${c.total ? `<input type="checkbox" class="scwm-grim-book" value="${esc(b)}" title="${tl("{0} élément(s) — dont {1} sort(s)", c.total, c.spell)}">` : ""}</td>
                <td>${esc(b)}</td>
                <td style="text-align:right;">${n(c.spell)}</td>
                <td style="text-align:right;">${n(c.weapon)}</td>
                <td style="text-align:right;">${n(c.equipment)}</td>
                <td style="text-align:right;">${n(c.autre)}</td>
                <td style="text-align:right;font-weight:600;">${c.total}</td>
            </tr>`).join("");

        const badge = (val, cls, lab) => val ? `<span class="scwm-grim-b ${cls}" title="${lab}">${val}</span>` : "";
        const pcRows = data.pcs.map(p => {
            const perBook = Object.entries(p.perBook)
                .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0], "fr", { sensitivity: "base" }));
            const bookDetails = perBook.map(([b, c]) => `
                <details class="scwm-grim-bd" data-aid="${esc(p.id)}" data-book="${esc(b)}">
                    <summary>
                        <i class="fa-solid fa-chevron-right scwm-grim-bchev"></i>
                        <span class="scwm-grim-bname">${esc(b)}</span>
                        <span class="scwm-grim-bbadges">${badge(c.spell, "sp", tl("Sorts"))}${badge(c.weapon, "wp", tl("Armes"))}${badge(c.equipment, "eq", tl("Équip."))}${badge(c.autre, "ot", tl("Autres"))}</span>
                    </summary>
                    <div class="scwm-grim-items"><span class="scwm-grim-loading">${tl("Chargement…")}</span></div>
                </details>`).join("");
            return `
            <details class="scwm-grim-pc">
                <summary>
                    <img src="${esc(p.img || "icons/svg/mystery-man.svg")}" alt="">
                    <span class="scwm-grim-name">${esc(p.name)}</span>
                    ${p.player ? `<span class="scwm-grim-player">${esc(p.player)}</span>` : ""}
                    <span class="scwm-grim-sum">${tl("{0} ext. · {1} sorts · {2} obj.", perBook.length, p.tot.spell, p.tot.total - p.tot.spell)}</span>
                    <i class="fa-solid fa-chevron-down scwm-grim-chevron"></i>
                </summary>
                <div class="scwm-grim-books">${bookDetails || `<p class="scwm-grim-empty">—</p>`}</div>
            </details>`;
        }).join("");

        return `
            <div class="scwm-casier-detail scwm-grim">
                <h2>${tl("<i class=\"fa-solid fa-book-sparkles\"></i> Extensions")}</h2>
                <p class="scwm-reg-legend">${tl("Contenu par livre source sur les personnages du dossier joueurs. La suppression des sorts demande le mot de passe admin.")}</p>

                <h3>${tl("Vue d'ensemble (tous les PJ)")}</h3>
                <table class="scwm-reg-table scwm-grim-global">
                    <thead><tr>
                        <th style="width:1.8em;"></th><th>${tl("Extension")}</th>
                        <th style="text-align:right;">${tl("Sorts")}</th><th style="text-align:right;">${tl("Armes")}</th>
                        <th style="text-align:right;">${tl("Équip.")}</th><th style="text-align:right;">${tl("Autres")}</th>
                        <th style="text-align:right;">${tl("Total")}</th>
                    </tr></thead>
                    <tbody>${globalRows || `<tr><td colspan="7" style="opacity:.6;">${tl("Aucun personnage dans le dossier joueurs.")}</td></tr>`}</tbody>
                </table>
                <div class="scwm-reg-toolbar" style="margin-top:8px;">
                    <span style="flex:1;font-size:.85em;color:#9a8b70;">${tl("Coche des extensions (colonne de gauche) puis ouvre la fenêtre de suppression pour choisir quels types retirer — ou tout. Structure jamais touchée.")}</span>
                    <button type="button" class="scwm-grim-del scwm-grim-del-all"><i class="fa-solid fa-trash"></i> ${tl("Supprimer…")}</button>
                </div>

                ${this.#ajoutClasseSection(books)}

                <h3 style="margin-top:16px;">${tl("<i class=\"fa-solid fa-dragon\"></i> Extensions du compendium des créatures")}</h3>
                <p class="scwm-reg-legend">${tl("Livres sources déjà présents dans le compendium des créatures — pour éviter de réimporter une extension en double.")}</p>
                <div class="scwm-grim-add">
                    <button type="button" class="scwm-grim-creabtn"><i class="fa-solid fa-list"></i> ${tl("Lister les extensions du compendium")}</button>
                    <div class="scwm-grim-creaout" style="flex:1 0 100%;"></div>
                </div>

                <h3 style="margin-top:14px;">${tl("Par personnage")}</h3>
                <div class="scwm-grim-list">${pcRows || `<p class="scwm-casier-empty">${tl("Aucun personnage.")}</p>`}</div>

                ${this.#lanceursSection()}
            </div>`;
    }

    // Phase 2b — ajouter les sorts d'une extension à une classe à liste complète.
    #ajoutClasseSection(books) {
        const avecSorts = books.filter(([, c]) => c.spell > 0);
        const opts = avecSorts.map(([b, c]) => `<option value="${esc(b)}">${esc(b)} (${c.spell})</option>`).join("");
        const classes = Object.entries(LABEL_CLASSE)
            .map(([id, lab]) => `<label class="scwm-grim-cl"><input type="checkbox" class="scwm-grim-addclass" value="${id}"> ${tl(lab)}</label>`).join("");
        return `
            <h3 style="margin-top:16px;">${tl("<i class=\"fa-solid fa-wand-magic-sparkles\"></i> Ajouter des sorts à une classe")}</h3>
            <p class="scwm-reg-legend">${tl("Ajoute à chaque PJ ayant la classe tous les sorts de cette classe issus de l'extension choisie (Clerc, Druide, Paladin, Artificier, Rôdeur préparent sur toute leur liste). Doublons ignorés, structure jamais touchée.")}</p>
            <div class="scwm-grim-add">
                <label>${tl("Extension :")}
                    <select class="scwm-grim-addbook">${opts || `<option value="">${tl("— aucune —")}</option>`}</select>
                </label>
                <div class="scwm-grim-classes">${classes}</div>
                <label class="scwm-grim-cl scwm-grim-cap"><input type="checkbox" class="scwm-grim-plafond"> ${tl("Plafonner au niveau lançable")}</label>
                <button type="button" class="scwm-grim-addbtn"><i class="fa-solid fa-plus"></i> ${tl("Ajouter aux classes cochées")}</button>
            </div>`;
    }

    // Rendu de la liste d'éléments d'une extension pour un PJ (dépliage niv. 2).
    #grimItemsHtml(items) {
        if (!items.length) return `<span class="scwm-grim-loading">—</span>`;
        const LAB = { spell: tl("Sorts"), weapon: tl("Armes"), equipment: tl("Équip."), autre: tl("Autres") };
        const groups = {};
        for (const it of items) (groups[it.cat] ??= []).push(it);
        return ["spell", "weapon", "equipment", "autre"].filter(k => groups[k]).map(k => {
            const lis = groups[k].map(it => {
                const lvl = it.cat === "spell"
                    ? ` <span class="scwm-grim-lvl">${it.level ? tl("niv. {0}", it.level) : tl("tour")}</span>` : "";
                return `<li>${esc(it.name)}${lvl}</li>`;
            }).join("");
            return `<div class="scwm-grim-cat"><h5>${LAB[k]} <span class="scwm-grim-catn">${groups[k].length}</span></h5><ul>${lis}</ul></div>`;
        }).join("");
    }

    // Phase 2a — magiciens sous leur quota de grimoire.
    #lanceursSection() {
        const rows = analyseLanceurs();
        if (!rows.length) return "";
        const body = rows.map(r => `
            <tr class="${r.manque ? "scwm-grim-under" : ""}">
                <td><img class="scwm-grim-mini" src="${esc(r.img || "icons/svg/mystery-man.svg")}" alt=""> ${esc(r.name)}${r.multi ? ` <i class="fa-solid fa-code-branch" title="${tl("Multiclassé : total approximatif")}"></i>` : ""}</td>
                <td style="text-align:center;">${r.niv}</td>
                <td style="text-align:center;">${r.connus}</td>
                <td style="text-align:center;">${r.quota}</td>
                <td style="text-align:center;font-weight:600;">${r.manque ? `<span class="scwm-grim-miss">-${r.manque}</span>` : "✓"}</td>
            </tr>`).join("");
        return `
            <h3 style="margin-top:14px;">${tl("<i class=\"fa-solid fa-book-journal-whills\"></i> Magiciens — quota de grimoire")}</h3>
            <p class="scwm-reg-legend">${tl("Règle PHB : un magicien a 6 sorts dans son grimoire au niveau 1, +2 à chaque niveau — soit 6 + 2×(niveau−1). « Grimoire » compté ici = ses sorts de niveau 1+ de la liste magicien (préparés ou non). « Manque » = sorts qu'il aurait dû obtenir en montant de niveau.")} <i class="fa-solid fa-code-branch"></i> ${tl("= multiclassé.")}</p>
            <table class="scwm-reg-table scwm-grim-casters">
                <thead><tr>
                    <th>${tl("Magicien")}</th><th style="text-align:center;">${tl("Niv.")}</th>
                    <th style="text-align:center;">${tl("Grimoire")}</th><th style="text-align:center;">${tl("Quota")}</th>
                    <th style="text-align:center;">${tl("Manque")}</th>
                </tr></thead>
                <tbody>${body}</tbody>
            </table>`;
    }

    // ---- Écouteurs ----
    #wire(root) {
        root.querySelectorAll(".scwm-casier-tab").forEach(btn =>
            btn.addEventListener("click", () => {
                this.#tab = btn.dataset.tab;
                this.#viewGmId = null;   // on quitte la vue dashboard d'un GM
                this.render();
            }));

        // ---- Onglet Extensions : suppression (fenêtre « par type ou tout ») ----
        root.querySelector(".scwm-grim-del")?.addEventListener("click", async () => {
            const livres = [...root.querySelectorAll(".scwm-grim-book:checked")].map(c => c.value);
            if (!livres.length) { ui.notifications?.warn(tl("Coche au moins une extension.")); return; }
            const r = await ouvrirSuppressionParExtension(livres);
            if (r) this.render();
        });

        // ---- Onglet Extensions : lister les extensions du compendium créatures ----
        root.querySelector(".scwm-grim-creabtn")?.addEventListener("click", async (ev) => {
            const btn = ev.currentTarget;
            const out = root.querySelector(".scwm-grim-creaout");
            if (!out) return;
            btn.disabled = true;
            out.innerHTML = `<span class="scwm-grim-loading">${tl("Lecture du compendium…")}</span>`;
            const r = await extensionsCompendiumCreatures();
            btn.disabled = false;
            if (!r?.ok) { out.innerHTML = `<p class="scwm-casier-empty">${tl("Compendium des créatures non réglé ou illisible.")}</p>`; return; }
            if (!r.rows.length) { out.innerHTML = `<p class="scwm-casier-empty">${tl("Compendium vide.")}</p>`; return; }
            const lignes = r.rows.map(([b, n]) => `<tr><td>${esc(b)}</td><td style="text-align:right;">${n}</td></tr>`).join("");
            out.innerHTML = `
                <p style="margin:2px 0 4px;font-size:.85em;color:#9a8b70;">${tl("{0} — {1} créature(s), {2} extension(s)", esc(r.packLabel), r.total, r.rows.length)}</p>
                <table class="scwm-reg-table scwm-grim-global" style="max-width:360px;">
                    <thead><tr><th>${tl("Extension")}</th><th style="text-align:right;">${tl("Créatures")}</th></tr></thead>
                    <tbody>${lignes}</tbody>
                </table>`;
        });

        // ---- Onglet Extensions : dépliage extension → éléments (à la demande) ----
        root.querySelectorAll(".scwm-grim-bd").forEach(d =>
            d.addEventListener("toggle", () => {
                if (!d.open || d.dataset.loaded) return;
                d.dataset.loaded = "1";
                const box = d.querySelector(".scwm-grim-items");
                if (box) box.innerHTML = this.#grimItemsHtml(itemsDuLivre(d.dataset.aid, d.dataset.book));
            }));

        // ---- Onglet Extensions : ajout de sorts à une classe ----
        root.querySelector(".scwm-grim-addbtn")?.addEventListener("click", async () => {
            const book = root.querySelector(".scwm-grim-addbook")?.value || "";
            const idents = [...root.querySelectorAll(".scwm-grim-addclass:checked")].map(c => c.value);
            if (!book) { ui.notifications?.warn(tl("Choisis une extension.")); return; }
            if (!idents.length) { ui.notifications?.warn(tl("Coche au moins une classe.")); return; }
            const plafonner = !!root.querySelector(".scwm-grim-plafond")?.checked;
            const r = await ajouterSortsAClasses(book, idents, { plafonner });
            if (r) this.render();
        });

        // ---- Suivi des GM : ouvrir / fermer le dashboard d'un GM ----
        root.querySelectorAll(".scwm-casier-gm-open").forEach(el =>
            el.addEventListener("click", () => { this.#viewGmId = el.dataset.gm; this.render(); }));
        root.querySelector(".scwm-casier-gm-back")?.addEventListener("click", () => { this.#viewGmId = null; this.render(); });

        root.querySelectorAll(".scwm-casier-page[data-draft-id]").forEach(pg =>
            pg.addEventListener("click", () => {
                this.#selectedId = pg.dataset.draftId;
                this.render();
            }));

        // ---- Onglet Monde : fiches PNJ / lieux / organisations ----
        if (this.#tab === "monde") cablerOngletMonde(root, () => this.render(), this.#mondeEtat);

        // ---- Onglet Poids des scènes : calcul asynchrone + remplissage ----
        if (this.#tab === "scenesize") {
            const out = root.querySelector(".scwm-scenesize-out");
            const run = async () => {
                if (out) out.innerHTML = `<p style="opacity:.7;">${tl("<i class=\"fa-solid fa-spinner fa-spin\"></i> Calcul en cours…")}</p>`;
                try {
                    const res = await measureWorld();
                    if (out) out.innerHTML = worldSizeTablesHtml(res);
                } catch (e) {
                    journal.avert(tl("[casier] poids du monde :"), e);
                    if (out) out.innerHTML = `<p style="color:#c0392b;">${tl("Échec du calcul.")}</p>`;
                }
            };
            run();
            root.querySelector(".scwm-scenesize-calc")?.addEventListener("click", () => run());
        }

        // ---- Onglet Registre : filtre / tri / export CSV (100% client) ----
        const regTable = root.querySelector(".scwm-reg-table");
        if (regTable) {
            const tbody = regTable.querySelector("tbody");
            const allRows = () => Array.from(tbody.querySelectorAll("tr.scwm-reg-row"));

            // Clic sur une ligne → ouvre la fiche du PJ.
            root.querySelectorAll("tr.scwm-reg-clickable").forEach(tr =>
                tr.addEventListener("click", () => game.actors.get(tr.dataset.actor)?.sheet.render(true)));

            // Filtre live (masque les lignes, met à jour le compteur).
            const filter = root.querySelector(".scwm-reg-filter");
            const count  = root.querySelector(".scwm-reg-count");
            const applyFilter = () => {
                const q = (filter?.value || "").toLowerCase().trim();
                let shown = 0;
                for (const tr of allRows()) {
                    const hit = !q || tr.textContent.toLowerCase().includes(q);
                    tr.style.display = hit ? "" : "none";
                    if (hit) shown++;
                }
                if (count) count.textContent = `${shown} PJ`;
            };
            filter?.addEventListener("input", applyFilter);

            // Tri au clic sur l'en-tête (alterne asc/desc).
            let sortDir = {};
            root.querySelectorAll(".scwm-reg-sort").forEach(th => th.addEventListener("click", () => {
                const col  = Number(th.dataset.col);
                const num  = th.dataset.type === "num";
                const dir  = sortDir[col] = -(sortDir[col] || 1);   // bascule
                const rows = allRows().sort((a, b) => {
                    const va = a.children[col]?.textContent.trim() ?? "";
                    const vb = b.children[col]?.textContent.trim() ?? "";
                    const c  = num ? (parseFloat(va) || 0) - (parseFloat(vb) || 0)
                                   : va.localeCompare(vb, "fr", { sensitivity: "base" });
                    return c * dir;
                });
                rows.forEach(r => tbody.appendChild(r));
                root.querySelectorAll(".scwm-reg-sort").forEach(h => h.dataset.arrow = "");
                th.dataset.arrow = dir > 0 ? " ▲" : " ▼";
            }));

            // Export CSV (lignes visibles, dans l'ordre courant).
            root.querySelector(".scwm-reg-csv")?.addEventListener("click", () => {
                const header = [tl("Joueur"), tl("Perso"), tl("Classe(s)"), tl("Sous-classe(s)"), tl("Espèce"), tl("Niveau total"), tl("État"), tl("Validé par")];
                const esc = (s) => `"${String(s).replace(/"/g, '""')}"`;
                const lines = [header.map(esc).join(";")];
                for (const tr of allRows()) {
                    if (tr.style.display === "none") continue;
                    const c = tr.children;
                    lines.push([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]]
                        .map(td => esc(td?.textContent.trim() ?? "")).join(";"));
                }
                const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
                const url  = URL.createObjectURL(blob);
                const a    = document.createElement("a");
                a.href = url; a.download = "registre-pj.csv";
                document.body.appendChild(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
            });
        }

        // ---- Onglet Validation ----
        root.querySelectorAll(".scwm-cv-approve").forEach(b => b.addEventListener("click", async () => { await approveCreation(b.dataset.user); this.render(); refreshCasierBadge(); }));
        root.querySelectorAll(".scwm-cv-reject").forEach(b => b.addEventListener("click", async () => { await rejectCreation(b.dataset.user); this.render(); refreshCasierBadge(); }));
        root.querySelectorAll(".scwm-cv-validate").forEach(b => b.addEventListener("click", async () => { await validateActor(b.dataset.actor); this.render(); refreshCasierBadge(); }));
        root.querySelectorAll(".scwm-cv-return").forEach(b => b.addEventListener("click", async () => { await returnActor(b.dataset.actor); this.render(); refreshCasierBadge(); }));
        root.querySelectorAll(".scwm-cv-delapprove").forEach(b => b.addEventListener("click", async () => {
            const ac = game.actors.get(b.dataset.actor);
            const ok = await Dialog.confirm({
                title: tl("Supprimer le personnage"),
                content: `<p>${tl("Supprimer <strong>définitivement</strong> <strong>{0}</strong> ? Cette action est irréversible.", esc(ac?.name ?? ""))}</p>`,
                defaultYes: false
            });
            if (!ok) return;
            await approveDeletion(b.dataset.actor); this.render(); refreshCasierBadge();
        }));
        root.querySelectorAll(".scwm-cv-delreject").forEach(b => b.addEventListener("click", async () => { await rejectDeletion(b.dataset.actor); this.render(); refreshCasierBadge(); }));
        root.querySelectorAll(".scwm-cv-grantlvl").forEach(b => b.addEventListener("click", async () => { await grantLevelUp(b.dataset.actor); this.render(); refreshCasierBadge(); }));
        root.querySelectorAll(".scwm-cv-openactor").forEach(b => b.addEventListener("click", () => game.actors.get(b.dataset.actor)?.sheet.render(true)));

        // ---- Boutons de réinitialisation (maintenance, par page) ----

        // Onglet Temps morts embarqué : câblage + application des gains.
        if (this.#tab === "downtime") {
            wireDowntime(root);
            root.querySelector(".scwm-casier-apply-tm")?.addEventListener("click", async () => {
                await applyDowntimeFromRoot(root);
                this.render();
            });
        }

        // Présentation du dashboard : sauvegarde à la perte de focus.
        const pres = root.querySelector(".scwm-casier-presentation");
        if (pres) pres.addEventListener("change", () => setPresentation(game.user.id, pres.value));

        // Sauvegarde des notes à la volée (perte de focus).
        const notes = root.querySelector(".scwm-casier-notes");
        if (notes) {
            notes.addEventListener("change", async () => {
                const d = myDrafts().find(x => x.id === this.#selectedId);
                if (!d) return;
                d.notes = notes.value;
                await saveSessionDraft(d);
            });
        }

        // Édition des intrigues (tags) du rapport → brouillon + journal synchro.
        root.querySelectorAll(".scwm-casier-tag").forEach(cb => cb.addEventListener("change", async () => {
            const d = myDrafts().find(x => x.id === this.#selectedId);
            if (!d) return;
            const tags = [...root.querySelectorAll(".scwm-casier-tag:checked")].map(c => c.value);
            d.tags = tags;
            await saveSessionDraft(d);
            await setSessionLogTags(d.id, tags);
            // reflet visuel de la puce
            const chip = cb.closest(".scwm-casier-tagchip");
            if (chip) chip.style.background = cb.checked ? "rgba(154,123,30,0.18)" : "";
        }));

        // Créer une intrigue PERSO à la volée dans le Casier.
        const newTagInput = root.querySelector(".scwm-casier-newtag");
        const addPersoTag = async () => {
            const v = (newTagInput?.value || "").trim();
            if (!v) return;
            const d = myDrafts().find(x => x.id === this.#selectedId);
            if (!d) return;
            const perso = game.settings.get(MOD, "sessionTagsPersonal") || [];
            if (!perso.some(x => String(x).toLowerCase() === v.toLowerCase())) {
                try { await game.settings.set(MOD, "sessionTagsPersonal", [...perso, v]); } catch (e) {}
            }
            d.tags = [...new Set([...(d.tags ?? []), v])];
            await saveSessionDraft(d);
            await setSessionLogTags(d.id, d.tags);
            if (newTagInput) newTagInput.value = "";
            this.render();
        };
        root.querySelector(".scwm-casier-addtag")?.addEventListener("click", (e) => { e.preventDefault(); addPersoTag(); });
        newTagInput?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addPersoTag(); } });

        // Édition de l'attribution en attente (étoiles ou XP).
        const awardBox = root.querySelector(".scwm-casier-award");
        if (awardBox?.dataset.type === "stars") {
            const paint = (n) => {
                awardBox.querySelectorAll(".scwm-casier-star").forEach(b => { b.style.color = Number(b.dataset.n) <= n ? "#e6be3c" : "#888"; });
                const c = awardBox.querySelector(".scwm-casier-star-count");
                if (c) c.textContent = tl("{0} étoile{1}", n, n > 1 ? "s" : "");
            };
            awardBox.querySelectorAll(".scwm-casier-star").forEach(b => b.addEventListener("click", async () => {
                const n = Math.max(1, Number(b.dataset.n) || 1);
                const d = myDrafts().find(x => x.id === this.#selectedId);
                if (!d?.pendingAward) return;
                d.pendingAward.n = n;
                await saveSessionDraft(d);
                paint(n);
            }));
        } else if (awardBox?.dataset.type === "xp") {
            awardBox.querySelectorAll(".scwm-casier-xp").forEach(inp => inp.addEventListener("change", async () => {
                const d = myDrafts().find(x => x.id === this.#selectedId);
                if (!d?.pendingAward) return;
                d.pendingAward.perActor ??= {};
                const g = Math.max(0, Math.round(Number(inp.value) || 0));
                if (g) d.pendingAward.perActor[inp.dataset.actorId] = g;
                else delete d.pendingAward.perActor[inp.dataset.actorId];
                await saveSessionDraft(d);
            }));
        }

        root.querySelector(".scwm-casier-send")?.addEventListener("click", async () => {
            const d = myDrafts().find(x => x.id === this.#selectedId);
            if (!d) return;
            if (notes) d.notes = notes.value;
            const ok = await sendSessionReport(d);
            if (!ok) return;   // avertissement déjà émis (webhook manquant / échec)
            // Attribution différée : appliquée SEULEMENT maintenant, l'envoi ayant réussi.
            if (d.pendingAward) { try { await applyDeferredAward(d.pendingAward); } catch (e) { journal.avert(tl("[WestMarch] Attribution différée :"), e); } }
            await deleteSessionDraft(d.id);
            this.#selectedId = null;
            ui.notifications.info(d.pendingAward ? tl("Rapport envoyé et attribution appliquée.") : tl("Rapport de session envoyé sur Discord."));
            refreshCasierBadge();
            this.render();
        });

        root.querySelector(".scwm-casier-delete")?.addEventListener("click", async () => {
            const d = myDrafts().find(x => x.id === this.#selectedId);
            if (!d) return;
            const ok = await foundry.applications.api.DialogV2.confirm({
                window:  { title: tl("Supprimer le rapport") },
                content: `<p>${tl("Supprimer définitivement le brouillon <strong>Rapport — {0}</strong> ?", esc(d.dateDisplay))}</p>`
            });
            if (!ok) return;
            await deleteSessionDraft(d.id);
            this.#selectedId = null;
            refreshCasierBadge();
            this.render();
        });
    }
}

// ---- « Préparer l'ouverture du serveur » (réglages du module, protégé par le
// mot de passe admin) : efface d'un coup les données laissées par les tests.
// Choix par cases à cocher, puis confirmation par la saisie du mot « RESET ».
const LIB_RESET = {
    sessionDrafts:           () => tl("les rapports en attente"),
    sessionForumThreads:     () => tl("les fils Discord"),
    sessionLog:              () => tl("le journal des sessions (présence, assiduité)"),
    expeditionRevealedZones: () => tl("les zones révélées de la carte")
};
export async function preparerOuverture() {
    if (!game.user.isGM) return;
    if (!(await verifierAdmin(tl("Préparer l'ouverture du serveur")))) return;
    const pjs = (game.actors ?? []).filter(a => a.type === "character" && a.hasPlayerOwner)
        .sort((a, b) => a.name.localeCompare(b.name, "fr", { sensitivity: "base" }));
    const nbExp = pjs.reduce((n, a) => n + getExpeditions(a).length, 0);
    const nbTm = pjs.filter(a => a.getFlag(MOD, "tm") != null).length;
    const nbDemandes = getCreationRequests().length + getLevelUpRequests().length;
    const len = (k) => { const v = game.settings.get(MOD, k); return Array.isArray(v) ? v.length : Object.keys(v ?? {}).length; };

    const options = [
        { key: "sessionDrafts",           label: tl("Rapports en attente"),                         n: len("sessionDrafts") },
        { key: "sessionForumThreads",     label: tl("Fils Discord des rapports"),                   n: len("sessionForumThreads") },
        { key: "sessionLog",              label: tl("Journal des sessions (présence, assiduité, dernière session)"), n: len("sessionLog") },
        { key: "expeditionRevealedZones", label: tl("Zones révélées de la carte des expéditions"),  n: len("expeditionRevealedZones") },
        { key: "expeditions",             label: tl("Historique des expéditions sur les fiches de PJ (en cours et clôturées)"), n: nbExp },
        { key: "tm",                      label: tl("Temps morts déclarés sur les fiches de PJ"),   n: nbTm },
        { key: "demandes",                label: tl("Demandes de création et de montée de niveau en attente"), n: nbDemandes },
    ];
    const ligne = (o) => `<label style="display:flex;gap:8px;align-items:center;padding:2px 0;">
        <input type="checkbox" name="opt" value="${o.key}" checked>
        <span style="flex:1;">${esc(o.label)}</span><span style="opacity:.7;">${o.n}</span></label>`;
    const lignePj = (a) => `<label style="display:flex;gap:8px;align-items:center;padding:2px 0;">
        <input type="checkbox" name="pj" value="${a.id}">
        <img src="${esc(a.img ?? "icons/svg/mystery-man.svg")}" style="width:22px;height:22px;border:none;object-fit:cover;">
        <span style="flex:1;">${esc(a.name)}</span><span style="opacity:.7;">${esc(playerOf(a))}</span></label>`;
    const content = `
        <div class="scwm-ouverture">
            <p style="margin:0 0 6px;">${tl("Coche ce qu'il faut effacer. Les nombres indiquent ce qui sera supprimé.")}</p>
            ${options.map(ligne).join("")}
            <h4 style="margin:10px 0 4px;">${tl("Fiches de PJ à supprimer (tests)")}</h4>
            <p style="margin:0 0 4px;font-size:11px;opacity:.8;">${tl("Aucune n'est cochée par défaut. Les statistiques et le registre comptent toutes les fiches de PJ qui ont un joueur : supprime ici celles qui ont servi aux tests.")}</p>
            <div style="max-height:200px;overflow-y:auto;">${pjs.map(lignePj).join("") || `<em style="opacity:.7;">${tl("Aucune fiche de PJ.")}</em>`}</div>
            <p style="margin:10px 0 4px;color:#c0392b;">${tl("<i class=\"fa-solid fa-triangle-exclamation\"></i> Action <strong>irréversible</strong>, pour tous les MJ. Tape <strong>RESET</strong> pour confirmer :")}</p>
            <input type="text" class="scwm-reset-input" autocomplete="off" placeholder="RESET" style="width:100%;box-sizing:border-box;" />
        </div>`;

    let choix = null;
    const res = await foundry.applications.api.DialogV2.wait({
        window: { title: tl("Préparer l'ouverture du serveur"), icon: "fa-solid fa-broom" },
        position: { width: 520 },
        content,
        rejectClose: false,
        buttons: [
            { action: "cancel", label: tl("Annuler"), icon: "fa-solid fa-xmark", default: true },
            { action: "go", label: tl("Effacer"), icon: "fa-solid fa-trash-can",
              callback: (e, b, dlg) => {
                  const el = dlg.element;
                  if ((el.querySelector(".scwm-reset-input")?.value || "").trim().toUpperCase() !== "RESET") return false;
                  choix = {
                      opts: new Set([...el.querySelectorAll('input[name="opt"]:checked')].map(i => i.value)),
                      pjs: [...el.querySelectorAll('input[name="pj"]:checked')].map(i => i.value)
                  };
                  return true;
              } }
        ]
    }).catch(() => "cancel");
    if (res !== true || !choix) {
        if (res === false) ui.notifications?.warn(tl("Réinitialisation annulée : le mot « RESET » n'a pas été saisi correctement."));
        return;
    }

    const fait = [];
    try {
        // Fiches de test d'abord : inutile de nettoyer ce qui va disparaître.
        if (choix.pjs.length) {
            await Actor.implementation.deleteDocuments(choix.pjs);
            fait.push(tl("{0} fiche(s) supprimée(s)", choix.pjs.length));
        }
        const restants = (game.actors ?? []).filter(a => a.type === "character");

        for (const k of ["sessionDrafts", "sessionForumThreads", "sessionLog", "expeditionRevealedZones"]) {
            if (!choix.opts.has(k)) continue;
            const v = game.settings.get(MOD, k);
            await game.settings.set(MOD, k, Array.isArray(v) ? [] : {});
            fait.push(LIB_RESET[k]?.() ?? k);
        }
        if (choix.opts.has("expeditions")) {
            const cibles = restants.filter(a => a.getFlag(MOD, "expeditions") != null);
            for (const a of cibles) await a.unsetFlag(MOD, "expeditions");
            fait.push(tl("historique des expéditions ({0} fiche(s))", cibles.length));
        }
        if (choix.opts.has("tm")) {
            const cibles = restants.filter(a => a.getFlag(MOD, "tm") != null);
            for (const a of cibles) await a.unsetFlag(MOD, "tm");
            fait.push(tl("temps morts ({0} fiche(s))", cibles.length));
        }
        if (choix.opts.has("demandes")) {
            for (const u of game.users ?? []) if (!u.isGM && u.getFlag(MOD, "charRequest")) await u.unsetFlag(MOD, "charRequest");
            for (const a of restants) {
                if (a.getFlag(MOD, "pendingLevelUp") != null) await a.unsetFlag(MOD, "pendingLevelUp");
                if (a.getFlag(MOD, "levelUpGranted") != null) await a.unsetFlag(MOD, "levelUpGranted");
            }
            fait.push(tl("demandes en attente"));
        }
        ui.notifications?.info(tl("Ouverture du serveur — effacé : {0}.", fait.join(", ") || tl("rien")), { permanent: true });
        journal.info(tl("[WestMarch] Préparer l'ouverture du serveur :"), fait);
    } catch (err) {
        journal.erreur(tl("[WestMarch] Préparer l'ouverture du serveur :"), err);
        ui.notifications?.error(tl("Échec de la réinitialisation (voir console)."));
    }
    if (_casierApp?.rendered) _casierApp.render();
    refreshCasierBadge();
}


let _casierApp = null;
export function openCasier() {
    if (!_casierApp) _casierApp = new CasierApp();
    _casierApp.render(true);
}

// Force un rafraîchissement du badge de notif sur le bouton Casier.
export function refreshCasierBadge() {
    try { ui.controls?.render?.(); } catch (e) {}
}

// Fenêtre (lecture seule) des présentations des MJ — accessible aux joueurs.
// Une carte par MJ qui a écrit une présentation : avatar, nom, début du texte ;
// un clic déplie le texte complet (élément <details> natif). Les MJ sans
// présentation sont regroupés en une ligne discrète en bas.
// Styles : styles/casier.css (.scwm-gmp-*). Pas de <style> dans le contenu :
// Foundry le retire des fenêtres.
export function openGmPresentations() {
    const gms = (game.users ?? []).filter(u => u.isGM)
        .sort((a, b) => a.name.localeCompare(b.name, game.i18n?.lang || "fr"));
    const avec = gms.filter(g => getPresentation(g.id));
    const sans = gms.filter(g => !getPresentation(g.id));
    const apercu = (t) => {
        const ligne = String(t).split(/\n+/).map(x => x.trim()).find(Boolean) ?? "";
        return ligne.length > 140 ? ligne.slice(0, 140).trimEnd() + "…" : ligne;
    };
    const avatar = (u) => `<img class="scwm-gmp-avatar" src="${esc(u.avatar || "icons/svg/mystery-man.svg")}" alt="">`;

    const cartes = avec.map(gm => {
        const pres = getPresentation(gm.id);
        return `<details class="scwm-gmp-carte">
            <summary>
                ${avatar(gm)}
                <span class="scwm-gmp-tete">
                    <span class="scwm-gmp-nom">${esc(gm.name)}${gm.active ? `<span class="scwm-gmp-enligne" data-tooltip="${tl("En ligne")}"></span>` : ""}</span>
                    <span class="scwm-gmp-apercu">${esc(apercu(pres))}</span>
                </span>
                <i class="fa-solid fa-chevron-down scwm-gmp-chevron"></i>
            </summary>
            <div class="scwm-gmp-texte scrollable">${esc(pres).replace(/\n/g, "<br>")}</div>
        </details>`;
    }).join("");

    const pied = sans.length
        ? `<div class="scwm-gmp-sans"><span>${tl("Sans présentation :")}</span> ${sans.map(g => `<span class="scwm-gmp-pastille">${esc(g.name)}</span>`).join("")}</div>`
        : "";
    const corps = (cartes || `<p class="scwm-gmp-vide">${tl("Aucun MJ n'a encore écrit de présentation.")}</p>`) + pied;
    const vide = !gms.length ? `<p class="scwm-gmp-vide">${tl("Aucun MJ.")}</p>` : "";

    foundry.applications.api.DialogV2.wait({
        window:   { title: tl("Présentations des MJ"), icon: "fa-solid fa-user-shield" },
        position: { width: 520 },
        classes:  ["scwm-gmp-fenetre"],
        content:  `<div class="scwm-gmp">
            ${avec.length ? `<p class="scwm-gmp-aide">${tl("Cliquez sur un MJ pour lire sa présentation.")}</p>` : ""}
            <div class="scwm-gmp-liste scrollable">${vide || corps}</div>
        </div>`,
        rejectClose: false,
        buttons: [{ action: "close", label: tl("Fermer"), icon: "fa-solid fa-xmark", default: true }]
    }).catch(() => {});
}

const casierActif = () => { try { return game.settings.get(MOD, "enableCasierGm") !== false; } catch { return true; } };

export function CasierHooks() {
    Hooks.on("getSceneControlButtons", (controls) => {
        if (!game.user.isGM || !casierActif()) return;
        if (!controls.westmarch) {
            controls.westmarch = { name: "westmarch", title: "WestMarch", icon: "fa-solid fa-hammer", layer: "tokens", tools: {} };
        }
        controls.westmarch.tools.casier = {
            name:     "casier",
            title:    tl("Casier de {0}", game.user.name),
            icon:     "fa-solid fa-box-archive",
            button:   true,
            onChange: () => openCasier(),
            visible:  true
        };
    });

    // Bouton JOUEUR : voir les présentations des MJ (lecture seule).
    Hooks.on("getSceneControlButtons", (controls) => {
        if (game.user.isGM) return;   // le MJ a déjà le Casier complet
        if (!casierActif()) return;
        if (!controls.westmarch) {
            controls.westmarch = { name: "westmarch", title: "WestMarch", icon: "fa-solid fa-hammer", layer: "tokens", tools: {} };
        }
        controls.westmarch.tools.gmPresentations = {
            name:     "gmPresentations",
            title:    tl("Présentations des MJ"),
            icon:     "fa-solid fa-user-shield",
            button:   true,
            onChange: () => openGmPresentations(),
            visible:  true
        };
    });

    // Pastille de notification sur le bouton Casier si des rapports sont en
    // attente (par GM — aucun suivi inter-GM des rapports).
    Hooks.on("renderSceneControls", (app, html) => {
        if (!game.user.isGM) return;
        const root = html instanceof HTMLElement ? html : html?.[0];
        const btn = root?.querySelector('[data-tool="casier"]');
        if (btn) btn.classList.toggle("scwm-has-drafts", myDrafts().length > 0);
    });

    Hooks.once("ready", () => {
        if (!game.user.isGM) return;

        // Ouvre le Casier via le bouton du message d'alerte (délégation globale).
        document.body.addEventListener("click", (e) => {
            if (e.target?.closest?.(".scwm-casier-open")) openCasier();
        });

        // Message chuchoté à soi-même (self-roll) rappelant les rapports en attente.
        setTimeout(() => {
            const n = myDrafts().length;
            if (n <= 0) return;
            ChatMessage.create({
                speaker: { alias: tl("Casier") },
                whisper: [game.user.id],
                content: `<div class="scwm-casier-alert">
                    <p>${tl("<i class=\"fa-solid fa-box-archive\"></i> Vous avez <strong>{0}</strong> rapport(s) de session en attente de finalisation.", n)}</p>
                    <button type="button" class="scwm-casier-open">${tl("<i class=\"fa-solid fa-up-right-from-square\"></i> Ouvrir le Casier")}</button>
                </div>`
            });
        }, 1500);
    });
}
