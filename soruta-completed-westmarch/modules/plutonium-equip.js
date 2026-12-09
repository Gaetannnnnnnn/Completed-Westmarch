// ============================================================
// plutonium-equip.js — Passer l'équipement de départ des classes (Plutonium)
//
// Quand on importe une classe avec Plutonium, son importeur ouvre une fenêtre
// « Starting Equipment » (équipement standard ou or/boutique). Si le réglage
// « plutoniumSkipClassEquipment » est coché, le module appuie sur « Skip » à
// la place du joueur dès que la fenêtre apparaît : la classe s'importe
// normalement, sans équipement ni or de départ.
//
// Repères dans le code de Plutonium (2.20.7, js/Bundle.js) :
//   - la fenêtre est la classe « EquipmentApp » (ApplicationV2) ;
//   - « Skip » = résoudre la fenêtre avec VeCt.SYM_UI_SKIP (global de 5etools),
//     que l'importeur de classe traite comme « pas d'équipement » ;
//   - la boutique ouverte à la main (menu de la fiche) a _isStandalone = true
//     et n'a pas de bouton Skip : elle n'est jamais touchée ;
//   - espèces et historiques passent par la même fenêtre, avec des données
//     réduites à { defaultData } : elles ne sont pas touchées non plus.
// Résoudre avec autre chose que SYM_UI_SKIP (null, undefined) ANNULERAIT
// l'import de la classe : sans ce symbole, on ne fait donc rien.
// © 2026 Soruta.
// ============================================================

import { MOD } from "./const.js";
import { journal } from "./log.js";
import { tl } from "./i18n.js";

const CLE = "plutoniumSkipClassEquipment";
const actif = () => { try { return game.settings.get(MOD, CLE) === true; } catch { return false; } };

// Vrai si `app` est la fenêtre d'équipement de départ ouverte par l'importeur
// de CLASSE de Plutonium.
export function estEquipementDeClasse(app) {
    if (app?.constructor?.name !== "EquipmentApp") return false;
    if (app._isStandalone) return false;                              // boutique ouverte à la main
    if (typeof app._pResolveAndClose !== "function") return false;
    const se = app._compCurrency?.startingEquipment;
    if (!se || typeof se !== "object") return false;
    // Classe : données 5etools complètes (default, goldAlternative, entries…).
    // Espèce / historique : { defaultData } seulement.
    return Object.keys(se).some(k => k !== "defaultData");
}

export function PlutoniumEquipHooks() {
    Hooks.on("renderApplicationV2", (app, element) => {
        if (!actif() || app?._scwmSkipEquip || !estEquipementDeClasse(app)) return;
        const SKIP = globalThis.VeCt?.SYM_UI_SKIP;
        if (!SKIP) {
            journal.avert(tl("[Équipement de départ] Plutonium a changé : impossible de passer la fenêtre automatiquement."));
            return;
        }
        app._scwmSkipEquip = true;
        try { (element ?? app.element)?.style?.setProperty("display", "none"); } catch { /* */ }
        Promise.resolve(app._pResolveAndClose(SKIP))
            .then(() => ui.notifications?.info(tl("Équipement de départ de la classe passé (réglage du serveur).")))
            .catch(e => journal.erreur(tl("[Équipement de départ] Échec du passage automatique :"), e));
    });
}
