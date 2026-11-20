const { ACTIONS } = require('../actions')

// The one question Basal answers for every command: which action the player wants
// (doc/command-tree.md — one flat question over all leaves). Labels are what the model reads;
// examples in them separate look-alike commands ("chodź tu" vs "chodź za mną").
// There is no "not a command" (TALK) option: measured on 447 logged utterances, without it Basal
// was confidently right on 91 commands instead of 60 and silenced none (with it, 1), while room talk
// went to UNKNOWN (115 of 160), where the rules decide and find nothing. Its veto of rule keywords
// in conversation had silenced none of 39 such sentences (doc/command-tree.md#rules).
const UNKNOWN = 'UNKNOWN'

const OPTIONS = {
  [ACTIONS.FOLLOW]: 'Idź za graczem, gdziekolwiek pójdzie (np. "chodź", "chodź za mną", "za mną")',
  [ACTIONS.COME_HERE]: 'Przyjdź do miejsca, w którym stoi gracz (np. "chodź tu", "chodź tutaj", "do mnie", "wróć")',
  [ACTIONS.STAY]: 'Zostań w miejscu i czekaj (np. "zostań", "czekaj")',
  [ACTIONS.STOP]: 'Natychmiast przestań robić to, co robisz (np. "stój", "stop", "przestań")',
  [ACTIONS.GO_TO]: 'Idź w miejsce, na które patrzy gracz, i tam czekaj (np. "idź tam", "stań tam", "podejdź tam")',
  [ACTIONS.SHOOT_BOW]: 'Strzelaj z łuku do potwora (np. "strzelaj z łuku", "strzel do szkieleta")',
  [ACTIONS.DEFEND_PLAYER]: 'Broń gracza przed potworami (np. "broń mnie", "pilnuj mnie")',
  [ACTIONS.ATTACK_NEAREST]: 'Zaatakuj najbliższego potwora albo zwierzę, które gracz nazwie (np. "atakuj", "zabij go", "zabij świnkę")',
  [ACTIONS.FLEE]: 'Uciekaj przed potworem (np. "uciekaj")',
  [ACTIONS.PICK_UP]: 'Podnieś przedmiot leżący na ziemi (np. "weź to", "podnieś", "łap")',
  // Collect, give and inventory questions say what sets them apart: "Kop 16 żelaza" was taken for
  // "ile masz żelaza?" (9 of 115 collects) until the labels did.
  [ACTIONS.COLLECT]: 'Idź i wykop albo zbierz surowiec, którego jeszcze nie masz: drewno, kamień, rudy, ziemię (np. "zbierz drewno", "wykop węgiel", "nakop andezytu", "wykop 10 miedzi", "przynieś mi złoto z kopalni")',
  [ACTIONS.HARVEST]: 'Zbierz dojrzałe plony z grządek i posiej je od nowa: pszenicę, marchewki, ziemniaki, buraki (np. "zbierz plony", "pozbieraj jedzenie z grządek", "zbierz zboże i posiej", "obrób grządki")',
  [ACTIONS.GIVE]: 'Oddaj graczowi przedmioty, które już masz przy sobie (np. "daj mi drewno", "daj mi pochodnie", "oddaj wszystko", "oddaj mi to, co nazbierałeś")',
  [ACTIONS.CRAFT]: 'Zrób (scraftuj) przedmiot z tego, co masz (np. "zrób pochodnie", "zrób kilof", "zrób stół")',
  [ACTIONS.SMELT]: 'Przetop coś w piecu: rudę na sztabki, surowe mięso, drewno na węgiel drzewny (np. "przetop żelazo", "upiecz mięso", "zrób węgiel drzewny")',
  [ACTIONS.STORE]: 'Odłóż swoje rzeczy do skrzyni (np. "odłóż rzeczy do skrzyni", "schowaj wszystko", "włóż kamień do skrzyni")',
  [ACTIONS.SET_CHEST]: 'Zapamiętaj skrzynię przy graczu jako swoją albo ją zapomnij (np. "tu jest twoja skrzynia", "to jest twoja skrzynia", "zapomnij skrzynię")',
  [ACTIONS.RECOVER_ITEMS]: 'Wróć tam, gdzie zginąłeś, i zbierz swoje rzeczy (np. "wróć po rzeczy", "idź po swoje rzeczy")',
  [ACTIONS.LOOT_CHESTS]: 'Idź na wyprawę, przeszukaj skrzynie w świecie i przynieś graczowi cenne rzeczy (np. "poszukaj skrzyń", "idź szukać skarbów", "przeszukaj skrzynie w okolicy")',
  [ACTIONS.REPORT_INVENTORY]: 'Tylko odpowiedz na pytanie gracza, co masz w ekwipunku; nic nie zbieraj i nie oddawaj (np. "co masz?", "jakie masz rudy?", "masz jedzenie?", "ile masz węgla?", "masz chleb?")',
  [ACTIONS.STATUS]: 'Powiedz, co teraz robisz (np. "co robisz?", "czym się zajmujesz?")',
  [ACTIONS.EQUIP_BEST]: 'Załóż najlepszą zbroję i weź najlepszą broń (np. "załóż zbroję", "ubierz się")',
  [ACTIONS.SET_MINE]: 'Zapamiętaj wejście do kopalni tam, gdzie stoi gracz, albo je zapomnij (np. "tu jest kopalnia", "ustaw kopalnię tutaj", "zapomnij kopalnię")',
  [ACTIONS.SET_HOME]: 'Zapamiętaj dom tam, gdzie stoi gracz, albo go zapomnij (np. "tu jest dom", "ustaw dom tutaj", "zapomnij dom")',
  [ACTIONS.GO_HOME]: 'Wróć sam do domu i tam zostań (np. "wróć do domu", "idź do domu")',
  [ACTIONS.LEAD_HOME]: 'Zaprowadź gracza do domu, czekając na niego po drodze (np. "prowadź do domu", "zaprowadź mnie do domu")',
  [ACTIONS.SET_SPAWN]: 'Ustaw swój punkt odrodzenia (np. "ustaw spawn", "ustaw spawn tutaj")',
  [ACTIONS.SLEEP]: 'Idź spać do łóżka (np. "idź spać", "śpij")',
  [UNKNOWN]: 'Polecenie dla bota, ale nie wiadomo jakie'
}

// Look-alike commands share one option in the main question; when Basal picks it, a second question
// picks the command inside. Basal spreads its confidence over look-alikes
// ("chodź" — FOLLOW 0.40, COME_HERE 0.35), so neither reaches the threshold although "go to the
// player" is clear. With these groups and the labels above, 115 commands were confidently right
// instead of 92, with 6 wrong instead of 10 (doc/command-tree.md#rules).
const GROUPS = {
  TO_PLAYER: {
    label: 'Idź do gracza: za nim albo tam, gdzie stoi (np. "chodź", "chodź za mną", "za mną", "chodź tu", "do mnie", "wróć")',
    actions: [ACTIONS.FOLLOW, ACTIONS.COME_HERE]
  },
  HOME: {
    label: 'Coś z domem: wróć do domu, zaprowadź tam gracza albo zapamiętaj dom (np. "idź do domu", "wróć do domu", "prowadź do domu", "tu jest dom")',
    actions: [ACTIONS.GO_HOME, ACTIONS.LEAD_HOME, ACTIONS.SET_HOME]
  }
}

// The main question: every option except the grouped ones, which are replaced by their group.
const grouped = new Set(Object.values(GROUPS).flatMap(group => group.actions))
const MAIN_OPTIONS = {
  ...Object.fromEntries(Object.entries(OPTIONS).filter(([key]) => !grouped.has(key))),
  ...Object.fromEntries(Object.entries(GROUPS).map(([key, group]) => [key, group.label]))
}

const QUESTION = 'Co gracz każe zrobić botowi?'

// Phrased so it doesn't presuppose the words were meant for the bot: "Gracz powiedział do bota: …"
// made Basal take "Mamo, zaraz przyjdę" for COME_HERE. Where it's unsure the rules still act
// (doc/plan.md, stage 3).
function stateFor (text) {
  return `Gracz gra w Minecraft z botem-towarzyszem i ma włączony mikrofon. Usłyszane zdanie: „${text}”. ` +
    'Bot ma reagować tylko na polecenia skierowane do niego.'
}

module.exports = { OPTIONS, GROUPS, MAIN_OPTIONS, QUESTION, UNKNOWN, stateFor }
