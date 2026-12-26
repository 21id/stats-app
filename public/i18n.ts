/** Five languages. New-alphabet Uzbek is spelled from the old one. */
export const LANGS = ["en", "ru", "uz", "uz_new", "tg"] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_NAMES: Record<Lang, string> = { en: "English", ru: "Русский", uz: "Oʻzbekcha", uz_new: "Özbekça", tg: "Тоҷикӣ" };

// key: [English, Russian, Uzbek, Tajik]
const rows = {
  students: ["Students", "Студенты", "Talabalar", "Донишҷӯён"],
  projects: ["Projects", "Проекты", "Loyihalar", "Лоиҳаҳо"],
  mine: ["My marks", "Мои отметки", "Belgilarim", "Қайдҳои ман"],
  theme: ["Theme", "Тема", "Mavzu", "Мавзӯъ"],
  language: ["Language", "Язык", "Til", "Забон"],
  updated: ["Updated at {t}", "Обновлено {t}", "Yangilangan: {t}", "Навсозӣ: {t}"],
  notUpdated: ["Not synced yet", "Данные ещё не загружены", "Maʼlumot hali yuklanmagan", "Маълумот ҳанӯз бор нашудааст"],
  coverage: ["{n} of {total} students loaded", "Загружено {n} из {total} студентов", "{total} talabadan {n} tasi yuklandi", "{n} аз {total} донишҷӯ бор шуд"],
  demo: ["Demo data", "Демо-данные", "Demo maʼlumot", "Маълумоти намоишӣ"],
  search: ["Search login", "Поиск по логину", "Login boʻyicha qidirish", "Ҷустуҷӯ аз рӯи логин"],
  filters: ["Filters", "Фильтры", "Filtrlar", "Филтрҳо"],
  moreFilters: ["More filters", "Ещё фильтры", "Boshqa filtrlar", "Филтрҳои дигар"],
  marksNotify: ["Setting a mark sends a message in your name to up to 3 interested students.", "Когда вы ставите отметку, до 3 заинтересованных студентов получают сообщение от вашего имени.", "Belgi qoʻysangiz, 3 tagacha qiziqqan talabaga sizning nomingizdan xabar boradi.", "Вақте ки қайд мегузоред, то 3 донишҷӯи манфиатдор аз номи шумо паём мегиранд."],
  noAccess: ["Student data is unavailable: the app has lost its permission to read it.", "Данные студентов недоступны: приложение лишилось разрешения их читать.", "Talabalar maʼlumoti yopiq: ilovaning uni oʻqish ruxsati bekor qilingan.", "Маълумоти донишҷӯён дастрас нест: барнома иҷозати хондани онро аз даст дод."],
  reset: ["Reset", "Сбросить", "Tozalash", "Тоза кардан"],
  copyLink: ["Copy link", "Скопировать ссылку", "Havoladan nusxa olish", "Нусхаи пайванд"],
  copied: ["Copied", "Скопировано", "Nusxa olindi", "Нусха гирифта шуд"],
  login: ["Login", "Логин", "Login", "Логин"],
  campus: ["Campus", "Кампус", "Kampus", "Кампус"],
  coalition: ["Coalition", "Коалиция", "Koalitsiya", "Коалитсия"],
  wave: ["Class (wave)", "Класс (волна)", "Sinf (toʻlqin)", "Синф (мавҷ)"],
  pool: ["Piscine (parallel)", "Бассейн (параллель)", "Basseyn (parallel)", "Басейн (параллел)"],
  level: ["Level", "Уровень", "Daraja", "Сатҳ"],
  xp: ["XP", "XP", "XP", "XP"],
  prp: ["PRP", "PRP", "PRP", "PRP"],
  crp: ["CRP", "CRP", "CRP", "CRP"],
  coins: ["Coins", "Коины", "Tangalar", "Тангаҳо"],
  xp3m: ["XP, 3 months", "XP за 3 месяца", "3 oylik XP", "XP дар 3 моҳ"],
  current: ["Current projects", "Текущие проекты", "Joriy loyihalar", "Лоиҳаҳои ҷорӣ"],
  status: ["Project status", "Статус проекта", "Loyiha holati", "Ҳолати лоиҳа"],
  allProjects: ["Needs all chosen", "Нужны все выбранные", "Tanlanganlarning hammasi", "Ҳамаи интихобшудаҳо"],
  min: ["From", "От", "Dan", "Аз"],
  max: ["To", "До", "Gacha", "То"],
  sortBy: ["Sort by", "Сортировка", "Saralash", "Тартиб"],
  found: ["Students: {n}", "Студентов: {n}", "{n} ta talaba", "{n} донишҷӯ"],
  nothing: ["Nothing matches these filters", "По этим фильтрам никого нет", "Bu filtrlarga mos hech kim yoʻq", "Мувофиқи ин филтрҳо касе нест"],
  prev: ["Back", "Назад", "Orqaga", "Қафо"],
  next: ["Next", "Вперёд", "Oldinga", "Пеш"],
  loading: ["Loading…", "Загрузка…", "Yuklanmoqda…", "Бор мешавад…"],
  failed: ["Could not load. Try again.", "Не удалось загрузить. Повторите.", "Yuklab boʻlmadi. Qayta urining.", "Бор нашуд. Боз кӯшиш кунед."],
  signIn: ["Sign in with 21ID to see this", "Войдите через 21ID, чтобы увидеть это", "Koʻrish uchun 21ID orqali kiring", "Барои дидан бо 21ID ворид шавед"],
  retry: ["Try again", "Повторить", "Qayta urinish", "Такрор"],
  doing: ["Doing now", "Делают сейчас", "Hozir bajarayotganlar", "Ҳоло иҷро мекунанд"],
  finished: ["Finished", "Сдали", "Tugatganlar", "Анҷом доданд"],
  teammate: ["Need a teammate", "Нужен напарник", "Sherik kerak", "Ҳамкор лозим"],
  reviewer: ["Need a reviewer", "Нужен проверяющий", "Tekshiruvchi kerak", "Санҷанда лозим"],
  can_review: ["Can review", "Могу проверить", "Tekshira olaman", "Санҷида метавонам"],
  nobody: ["Nobody yet", "Пока никого", "Hozircha hech kim yoʻq", "Ҳоло касе нест"],
  yourMarks: ["Your marks", "Ваши отметки", "Sizning belgilaringiz", "Қайдҳои шумо"],
  notYours: ["You can set marks on projects in your own list. A new project appears after the next sync.", "Отметки можно ставить на проекты из вашего списка. Новый проект появится после следующей синхронизации.", "Belgilarni faqat oʻz roʻyxatingizdagi loyihalarga qoʻyish mumkin. Yangi loyiha keyingi sinxronlashdan keyin chiqadi.", "Қайдро танҳо ба лоиҳаҳои рӯйхати худ гузоштан мумкин. Лоиҳаи нав пас аз ҳамоҳангсозии навбатӣ пайдо мешавад."],
  until: ["until {t}", "до {t}", "{t} gacha", "то {t}"],
  renew: ["Renew", "Продлить", "Uzaytirish", "Дароз кардан"],
  remove: ["Remove", "Убрать", "Olib tashlash", "Нест кардан"],
  marksHelp: ["A mark lasts 14 days. Renew it while you still need it.", "Отметка действует 14 дней. Продлевайте, пока она нужна.", "Belgi 14 kun amal qiladi. Kerak boʻlsa uzaytiring.", "Қайд 14 рӯз эътибор дорад. То лозим аст, дароз кунед."],
  noMarks: ["No marks yet. Open a project to set one.", "Отметок нет. Откройте проект, чтобы поставить.", "Belgilar yoʻq. Qoʻyish uchun loyihani oching.", "Қайд нест. Барои гузоштан лоиҳаро кушоед."],
  alerts: ["Message me when a matching mark appears", "Писать мне, когда появится подходящая отметка", "Mos belgi paydo boʻlsa, xabar yuborilsin", "Ҳангоми пайдо шудани қайди мувофиқ ба ман нависед"],
  alertsHelp: ["The 21ID bot sends at most 3 a day.", "Бот 21ID присылает не больше 3 в день.", "21ID boti kuniga koʻpi bilan 3 ta yuboradi.", "Боти 21ID дар як рӯз на беш аз 3 паём мефиристад."],
  contact: ["Contact", "Написать", "Yozish", "Навиштан"],
  contactTitle: ["Message {login} about {project}", "Написать {login} о проекте {project}", "{login}ga {project} haqida yozish", "Ба {login} оид ба {project} навиштан"],
  contactHelp: ["The 21ID bot delivers a ready message in your name.", "Бот 21ID доставит готовое сообщение от вашего имени.", "21ID boti tayyor xabarni sizning nomingizdan yetkazadi.", "Боти 21ID паёми тайёрро аз номи шумо мерасонад."],
  t_teammate: ["Let’s team up", "Давай в команду", "Jamoa boʻlaylik", "Биё даста шавем"],
  t_review: ["About a peer review", "О проверке", "Peer review haqida", "Оид ба санҷиш"],
  t_question: ["I have a question", "Есть вопрос", "Savolim bor", "Савол дорам"],
  noAccount: ["{login} cannot be reached through 21ID. Copy the login and write to them another way.", "{login} недоступен через 21ID. Скопируйте логин и напишите другим способом.", "{login} bilan 21ID orqali bogʻlanib boʻlmaydi. Loginni nusxalab, boshqa yoʻl bilan yozing.", "Бо {login} тавассути 21ID тамос гирифтан намешавад. Логинро нусха гирифта, бо роҳи дигар нависед."],
  copyLogin: ["Copy login", "Скопировать логин", "Loginni nusxalash", "Нусхаи логин"],
  sent: ["Message sent", "Сообщение отправлено", "Xabar yuborildi", "Паём фиристода шуд"],
  limit: ["Message limit for today reached", "Дневной лимит сообщений исчерпан", "Bugungi xabar limiti tugadi", "Маҳдудияти паёмҳои имрӯза тамом шуд"],
  close: ["Close", "Закрыть", "Yopish", "Пӯшидан"],
  xpReward: ["{n} XP", "{n} XP", "{n} XP", "{n} XP"],
  findProject: ["Search projects", "Поиск проектов", "Loyiha qidirish", "Ҷустуҷӯи лоиҳа"],
  more: ["first {n} of {total}", "первые {n} из {total}", "{total} tadan dastlabki {n} tasi", "{n}-тои аввал аз {total}"],
  ASSIGNED: ["Assigned", "Назначен", "Biriktirilgan", "Таъин шуд"],
  REGISTERED: ["Registered", "Записан", "Roʻyxatdan oʻtgan", "Сабт шуд"],
  IN_PROGRESS: ["In progress", "В работе", "Jarayonda", "Дар кор"],
  IN_REVIEWS: ["In reviews", "На проверке", "Tekshiruvda", "Дар санҷиш"],
  ACCEPTED: ["Accepted", "Сдан", "Qabul qilingan", "Қабул шуд"],
  FAILED: ["Failed", "Провален", "Muvaffaqiyatsiz", "Нагузашт"],
} satisfies Record<string, [string, string, string, string]>;
export type Key = keyof typeof rows;

const newAlphabet = (text: string) =>
  text.replace(/[OoGg]ʻ|[Ss]h|[Cc]h/g, (m) => ({ Oʻ: "Ö", oʻ: "ö", Gʻ: "Ğ", gʻ: "ğ", Sh: "Ş", sh: "ş", Ch: "Ç", ch: "ç" })[m] ?? m);

export function translate(lang: Lang, key: Key, values: Record<string, string | number> = {}): string {
  const row = rows[key];
  const text = lang === "ru" ? row[1] : lang === "uz" ? row[2] : lang === "uz_new" ? newAlphabet(row[2]) : lang === "tg" ? row[3] : row[0];
  return text.replace(/\{(\w+)\}/g, (all, name) => String(values[name] ?? all));
}

export const pickLang = (...wanted: (string | null | undefined)[]): Lang => {
  for (const value of wanted) {
    const found = LANGS.find((l) => l === value) ?? LANGS.find((l) => l === value?.slice(0, 2));
    if (found) return found;
  }
  return "en";
};
