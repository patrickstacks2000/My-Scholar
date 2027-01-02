export type SupportedLocale = 'en' | 'bem' | 'nya' | 'toi' | 'sn' | 'fr';

export interface LocaleOption {
  code: SupportedLocale;
  shortLabel: string;
  label: string;
  nativeLabel: string;
}

export const LOCALE_STORAGE_KEY = 'myscholar_preferred_locale';

export const SUPPORTED_LOCALES: readonly LocaleOption[] = [
  { code: 'en', shortLabel: 'EN', label: 'English', nativeLabel: 'English' },
  { code: 'bem', shortLabel: 'BEM', label: 'Bemba', nativeLabel: 'Ichibemba' },
  { code: 'nya', shortLabel: 'NYA', label: 'Nyanja', nativeLabel: 'Chinyanja' },
  { code: 'toi', shortLabel: 'TOI', label: 'Tonga', nativeLabel: 'Chitonga' },
  { code: 'sn', shortLabel: 'SN', label: 'Shona', nativeLabel: 'ChiShona' },
  { code: 'fr', shortLabel: 'FR', label: 'French', nativeLabel: 'Français' },
] as const;

const VALID_LOCALE_CODES = new Set<SupportedLocale>(SUPPORTED_LOCALES.map((l) => l.code));

export function normalizeLocale(raw: string | null | undefined): SupportedLocale {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (!clean) return 'en';
  const base = clean.split(/[-_]/)[0] as SupportedLocale;
  if (VALID_LOCALE_CODES.has(clean as SupportedLocale)) {
    return clean as SupportedLocale;
  }
  if (VALID_LOCALE_CODES.has(base)) {
    return base;
  }
  if (clean === 'ny' || clean === 'chinyanja' || clean === 'chewa') return 'nya';
  if (clean === 'bemba' || clean === 'ichibemba') return 'bem';
  if (clean === 'tonga' || clean === 'chitonga') return 'toi';
  if (clean === 'shona' || clean === 'chishona' || clean === 'sho') return 'sn';
  if (clean === 'french' || clean === 'francais' || clean === 'français') return 'fr';
  return 'en';
}

export interface TranslationDictionary {
  'nav.dashboard': string;
  'nav.social': string;
  'nav.lecturers': string;
  'nav.files': string;
  'nav.videos': string;
  'nav.kuzipa': string;
  'nav.exams': string;
  'nav.practice_exams': string;
  'nav.calendar': string;
  'nav.reminders': string;
  'nav.research': string;
  'nav.courses': string;
  'nav.studio': string;
  'nav.teaching': string;
  'nav.upload': string;
  'nav.payments': string;
  'nav.lecturer_profile': string;
  'nav.profile': string;
  'nav.admin': string;
  'header.sign_out': string;
  'header.language': string;
  'header.browse_files': string;
  'header.browse_videos': string;
  'header.install_app': string;
  'header.replay_tour': string;
  'header.active': string;
  'header.subscribed': string;
  'header.subscribe': string;
  'header.renew': string;
  'header.pay': string;
  'header.expired': string;
  'header.admin_unlimited': string;
  'role.student': string;
  'role.lecturer': string;
  'role.admin': string;
  'research.title': string;
  'research.subtitle': string;
  'research.tab.projects': string;
  'research.tab.templates': string;
  'research.tab.methodology': string;
  'research.tab.guides': string;
  'research.tab.apply': string;
  'research.action.new_project': string;
  'research.action.save_draft': string;
  'research.action.copy_md': string;
  'research.action.export_md': string;
  'research.action.generate_kuzipa': string;
  'research.action.assign_guide': string;
  'research.action.send_message': string;
  'research.action.apply_submit': string;
}

export type TranslationKey = keyof TranslationDictionary;

const EN_DICT: TranslationDictionary = {
  'nav.dashboard': 'Dashboard',
  'nav.social': 'Social Hub',
  'nav.lecturers': 'Lecturer Marketplace',
  'nav.files': 'File Hub',
  'nav.videos': 'Video Hub',
  'nav.kuzipa': 'Kuzipa AI',
  'nav.exams': 'Exam Folder & Quizlets',
  'nav.practice_exams': 'Practice Exams',
  'nav.calendar': 'Study Calendar',
  'nav.reminders': 'Reminders',
  'nav.research': 'Research',
  'nav.courses': 'Short Courses',
  'nav.studio': 'Course Studio',
  'nav.teaching': 'Teaching & Ledger',
  'nav.upload': 'Upload Resource',
  'nav.payments': 'Payments & Receipts',
  'nav.lecturer_profile': 'Lecturer Profile',
  'nav.profile': 'Academic Profile',
  'nav.admin': 'Admin Portal',
  'header.sign_out': 'Sign Out',
  'header.language': 'Language',
  'header.browse_files': 'Browse File Hub',
  'header.browse_videos': 'Browse Video Hub',
  'header.install_app': 'Install App',
  'header.replay_tour': 'Replay Tour',
  'header.active': 'Active',
  'header.subscribed': 'Subscribed',
  'header.subscribe': 'Subscribe',
  'header.renew': 'Renew',
  'header.pay': 'Pay',
  'header.expired': 'Expired',
  'header.admin_unlimited': 'Admin · Unlimited',
  'role.student': 'Student',
  'role.lecturer': 'Lecturer',
  'role.admin': 'Admin',
  'research.title': 'Research Workspace',
  'research.subtitle':
    'Draft dissertations, theses, and articles with templates, Kuzipa AI methodology design, and vetted lecturer guides.',
  'research.tab.projects': 'Projects & Drafts',
  'research.tab.templates': 'Templates',
  'research.tab.methodology': 'Methodology Designer',
  'research.tab.guides': 'Dissertation Guides',
  'research.tab.apply': 'Apply as a Guide',
  'research.action.new_project': 'New Project',
  'research.action.save_draft': 'Save Draft',
  'research.action.copy_md': 'Copy Draft Text',
  'research.action.export_md': 'Export Pack',
  'research.action.generate_kuzipa': 'Generate Starter Drafts with Kuzipa',
  'research.action.assign_guide': 'Assign to Project',
  'research.action.send_message': 'Send Feedback',
  'research.action.apply_submit': 'Submit Application',
};

const TRANSLATIONS: Record<SupportedLocale, Partial<TranslationDictionary>> = {
  en: EN_DICT,
  bem: {
    'nav.dashboard': 'Icintamba',
    'nav.social': 'Abanandi',
    'nav.lecturers': 'Bakafundisha',
    'nav.files': 'Amafayelo',
    'nav.videos': 'Amavidiyo',
    'nav.kuzipa': 'Kuzipa AI',
    'nav.exams': 'Ifyabwesha & Quizlets',
    'nav.practice_exams': 'Imishapo ya Mashindano',
    'nav.calendar': 'Kalenda ya Masambililo',
    'nav.reminders': 'Ifibukisho',
    'nav.research': 'Ukufwailisha',
    'nav.courses': 'Amasambililo Ayepi',
    'nav.studio': 'Cikuto ca Masambililo',
    'nav.teaching': 'Ukufundisha & Indalama',
    'nav.upload': 'Tuma Icitabo',
    'nav.payments': 'Imalilo & Amarisiti',
    'nav.lecturer_profile': 'Ifilolwa fya Kafundisha',
    'nav.profile': 'Ifilolwa fyandi',
    'nav.admin': 'Umutungulushi',
    'header.sign_out': 'Fuma',
    'header.language': 'Ululimi',
    'header.browse_files': 'Mona Amafayelo',
    'header.browse_videos': 'Mona Amavidiyo',
    'header.install_app': 'Bika App',
    'header.replay_tour': 'Pitulukeni Ulwendo',
    'header.active': 'Cilimo',
    'header.subscribed': 'Mwalilipila',
    'header.subscribe': 'Lipileni',
    'header.renew': 'Bwekeshani',
    'header.pay': 'Lipileni',
    'header.expired': 'Capwa',
    'header.admin_unlimited': 'Admin · Umutende',
    'role.student': 'Umwanafunzi',
    'role.lecturer': 'Kafundisha',
    'role.admin': 'Admin',
    'research.title': 'Ukufwailisha',
    'research.subtitle':
      'Lembeni amasambililo ya dissertation, thesis, na articles na ifipimo, Kuzipa AI, na bakafundisha abasuminishiwa.',
    'research.tab.projects': 'Imilimo & Amakopya',
    'research.tab.templates': 'Ifipimo',
    'research.tab.methodology': 'Inshila ya Kufwailisha',
    'research.tab.guides': 'Batungululi',
    'research.tab.apply': 'Lomba Ubutungululi',
    'research.action.new_project': 'Umulimo Upaya',
    'research.action.save_draft': 'Sunga Ikopya',
    'research.action.copy_md': 'Kopa Ifyalembwa',
    'research.action.export_md': 'Download Draft',
    'research.action.generate_kuzipa': 'Pangeni na Kuzipa AI',
    'research.action.assign_guide': 'Sonteni ku Mulimo',
    'research.action.send_message': 'Tuma Amashiwi',
    'research.action.apply_submit': 'Tuma Ukufwaya',
  },
  nya: {
    'nav.dashboard': 'Tsamba Loyamba',
    'nav.social': 'Anzanu',
    'nav.lecturers': 'Aphunzitsi',
    'nav.files': 'Mafayilo',
    'nav.videos': 'Mavidiyo',
    'nav.kuzipa': 'Kuzipa AI',
    'nav.exams': 'Mayeso & Quizlets',
    'nav.practice_exams': 'Mayeso Oyeseza',
    'nav.calendar': 'Kalendala Yophunzira',
    'nav.reminders': 'Zokumbutsa',
    'nav.research': 'Kafukufuku',
    'nav.courses': 'Maphunziro Aafupi',
    'nav.studio': 'Malo Opangira Maphunziro',
    'nav.teaching': 'Kuphunzitsa & Ndalama',
    'nav.upload': 'Ikani Zolemba',
    'nav.payments': 'Malipiro & Malisiti',
    'nav.lecturer_profile': 'Mbiri ya Mphunzitsi',
    'nav.profile': 'Mbiri Yanga',
    'nav.admin': 'Utsogoleri',
    'header.sign_out': 'Tulukani',
    'header.language': 'Chilankhulo',
    'header.browse_files': 'Onani Mafayilo',
    'header.browse_videos': 'Onani Mavidiyo',
    'header.install_app': 'Ikani App',
    'header.replay_tour': 'Onaninso Ulendo',
    'header.active': 'Ili Gwirabe',
    'header.subscribed': 'Munalipira',
    'header.subscribe': 'Lipirani',
    'header.renew': 'Konzaninso',
    'header.pay': 'Lipirani',
    'header.expired': 'Yatha',
    'header.admin_unlimited': 'Admin · Zopanda Malire',
    'role.student': 'Wophunzira',
    'role.lecturer': 'Mphunzitsi',
    'role.admin': 'Admin',
    'research.title': 'Malo a Kafukufuku',
    'research.subtitle':
      'Lembani dissertations, theses, ndi articles ndi zitsanzo, Kuzipa AI, ndi otsogolera ovomerezeka.',
    'research.tab.projects': 'Ntchito & Zolemba',
    'research.tab.templates': 'Zitsanzo',
    'research.tab.methodology': 'Njira za Kafukufuku',
    'research.tab.guides': 'Otsogolera',
    'research.tab.apply': 'Lemberani Utsogoleri',
    'research.action.new_project': 'Ntchito Yatsopano',
    'research.action.save_draft': 'Sungani',
    'research.action.copy_md': 'Koperani Zolemba',
    'research.action.export_md': 'Download Draft',
    'research.action.generate_kuzipa': 'Pangani ndi Kuzipa AI',
    'research.action.assign_guide': 'Perekani ku Ntchito',
    'research.action.send_message': 'Tumizani Uthenga',
    'research.action.apply_submit': 'Tumizani Fomu',
  },
  toi: {
    'nav.dashboard': 'Cintamba',
    'nav.social': 'Balongwe',
    'nav.lecturers': 'Bamayiisyi',
    'nav.files': 'Mafayilo',
    'nav.videos': 'Mavidiyo',
    'nav.kuzipa': 'Kuzipa AI',
    'nav.exams': 'Mabuzyo & Quizlets',
    'nav.practice_exams': 'Mabuzyo Akusoleka',
    'nav.calendar': 'Kalenda Yakuzya',
    'nav.reminders': 'Zyeezyanyo',
    'nav.research': 'Kuvwuntauzya',
    'nav.courses': 'Zyiisyo Zifwifwi',
    'nav.studio': 'Cikuto Cakuyisya',
    'nav.teaching': 'Kuyiisya & Mali',
    'nav.upload': 'Tuma Zyakubala',
    'nav.payments': 'Kubbadala & Malisiti',
    'nav.lecturer_profile': 'Makani a Bamayiisyi',
    'nav.profile': 'Makani Aangu',
    'nav.admin': 'Bwami',
    'header.sign_out': 'Zwa',
    'header.language': 'Mulaka',
    'header.browse_files': 'Bona Mafayilo',
    'header.browse_videos': 'Bona Mavidiyo',
    'header.install_app': 'Bika App',
    'header.replay_tour': 'Inda Alimwi',
    'header.active': 'Cilabezeka',
    'header.subscribed': 'Mwakabbadala',
    'header.subscribe': 'Bbadala',
    'header.renew': 'Sumpula',
    'header.pay': 'Bbadala',
    'header.expired': 'Camana',
    'header.admin_unlimited': 'Admin · Katakwe Magolelo',
    'role.student': 'Sikwiiya',
    'role.lecturer': 'Mumayiisyi',
    'role.admin': 'Admin',
    'research.title': 'Kuvwuntauzya',
    'research.subtitle':
      'Lemba dissertations, theses, a articles a zitondezyo, Kuzipa AI, a basololi bazuminwa.',
    'research.tab.projects': 'Milimo & Zyakulemba',
    'research.tab.templates': 'Zitondezyo',
    'research.tab.methodology': 'Nzila Zyakuwuntauzya',
    'research.tab.guides': 'Basololi',
    'research.tab.apply': 'Kumbila Busololi',
    'research.action.new_project': 'Mulimo Mupya',
    'research.action.save_draft': 'Bamba',
    'research.action.copy_md': 'Kopa Zilembedwe',
    'research.action.export_md': 'Download Draft',
    'research.action.generate_kuzipa': 'Panga a Kuzipa AI',
    'research.action.assign_guide': 'Bika ku Mulimo',
    'research.action.send_message': 'Tuma Mulumbe',
    'research.action.apply_submit': 'Tuma Kukumbila',
  },
  sn: {
    'nav.dashboard': 'Peji Rekutama',
    'nav.social': 'Shamwari',
    'nav.lecturers': 'Varairidzi',
    'nav.files': 'Mafaira',
    'nav.videos': 'Mavhidhiyo',
    'nav.kuzipa': 'Kuzipa AI',
    'nav.exams': 'Bvunzo & Quizlets',
    'nav.practice_exams': 'Bvunzo Dzokudzidzira',
    'nav.calendar': 'Karenda Yekudzidza',
    'nav.reminders': 'Zviyeuchidzo',
    'nav.research': 'Tsvakurudzo',
    'nav.courses': 'Zvidzidzo Zvipfupi',
    'nav.studio': 'Chitoro cheZvidzidzo',
    'nav.teaching': 'Kudzidzisa & Mari',
    'nav.upload': 'Isa Zvinyorwa',
    'nav.payments': 'Kubhadhara & Marisiti',
    'nav.lecturer_profile': 'Nhoroondo yeMurairidzi',
    'nav.profile': 'Nhoroondo Yangu',
    'nav.admin': 'Hutongi',
    'header.sign_out': 'Buda',
    'header.language': 'Mutauro',
    'header.browse_files': 'Ona Mafaira',
    'header.browse_videos': 'Ona Mavhidhiyo',
    'header.install_app': 'Isa App',
    'header.replay_tour': 'Dzokorora Rwendo',
    'header.active': 'Iri Kushanda',
    'header.subscribed': 'Wakabhadhara',
    'header.subscribe': 'Bhadhara',
    'header.renew': 'Vandudza',
    'header.pay': 'Bhadhara',
    'header.expired': 'Yapera',
    'header.admin_unlimited': 'Admin · Zvisina Muganhu',
    'role.student': 'Mudzidzi',
    'role.lecturer': 'Murairidzi',
    'role.admin': 'Admin',
    'research.title': 'Nzvimbo yeTsvakurudzo',
    'research.subtitle':
      'Nyora dissertations, theses, uye articles nemitemplate, Kuzipa AI methodology, uye varairidzi vakatenderwa.',
    'research.tab.projects': 'Mapurojekiti & Zvinyorwa',
    'research.tab.templates': 'Mitemplate',
    'research.tab.methodology': 'Nzira dzeTsvakurudzo',
    'research.tab.guides': 'Vatungamiri',
    'research.tab.apply': 'Nyorera Kutungamira',
    'research.action.new_project': 'Purojekiti Itsva',
    'research.action.save_draft': 'Chengetedza',
    'research.action.copy_md': 'Kopa Zvinyorwa',
    'research.action.export_md': 'Download Draft',
    'research.action.generate_kuzipa': 'Gadzira neKuzipa AI',
    'research.action.assign_guide': 'Isa kuPurojekiti',
    'research.action.send_message': 'Tumira Mhinduro',
    'research.action.apply_submit': 'Tumira Chikumbiro',
  },
  fr: {
    'nav.dashboard': 'Tableau de bord',
    'nav.social': 'Espace social',
    'nav.lecturers': 'Enseignants',
    'nav.files': 'Bibliothèque',
    'nav.videos': 'Vidéos',
    'nav.kuzipa': 'Kuzipa IA',
    'nav.exams': 'Dossier examens',
    'nav.practice_exams': 'Examens blancs',
    'nav.calendar': 'Calendrier',
    'nav.reminders': 'Rappels',
    'nav.research': 'Recherche',
    'nav.courses': 'Cours courts',
    'nav.studio': 'Studio de cours',
    'nav.teaching': 'Enseignement',
    'nav.upload': 'Importer',
    'nav.payments': 'Paiements',
    'nav.lecturer_profile': 'Profil enseignant',
    'nav.profile': 'Profil académique',
    'nav.admin': 'Administration',
    'header.sign_out': 'Déconnexion',
    'header.language': 'Langue',
    'header.browse_files': 'Parcourir fichiers',
    'header.browse_videos': 'Parcourir vidéos',
    'header.install_app': 'Installer l’app',
    'header.replay_tour': 'Revoir la visite',
    'header.active': 'Actif',
    'header.subscribed': 'Abonné',
    'header.subscribe': 'S’abonner',
    'header.renew': 'Renouveler',
    'header.pay': 'Payer',
    'header.expired': 'Expiré',
    'header.admin_unlimited': 'Admin · Illimité',
    'role.student': 'Étudiant',
    'role.lecturer': 'Enseignant',
    'role.admin': 'Admin',
    'research.title': 'Espace Recherche',
    'research.subtitle':
      'Rédigez mémoires, thèses et articles avec modèles, conception méthodologique Kuzipa IA et directeurs validés.',
    'research.tab.projects': 'Projets & Brouillons',
    'research.tab.templates': 'Modèles',
    'research.tab.methodology': 'Méthodologie',
    'research.tab.guides': 'Directeurs',
    'research.tab.apply': 'Postuler comme guide',
    'research.action.new_project': 'Nouveau projet',
    'research.action.save_draft': 'Enregistrer',
    'research.action.copy_md': 'Copier le brouillon',
    'research.action.export_md': 'Télécharger le brouillon',
    'research.action.generate_kuzipa': 'Générer avec Kuzipa',
    'research.action.assign_guide': 'Assigner au projet',
    'research.action.send_message': 'Envoyer',
    'research.action.apply_submit': 'Soumettre la candidature',
  },
};

export function translate(
  locale: SupportedLocale,
  key: TranslationKey,
  fallback?: string
): string {
  const dict = TRANSLATIONS[locale];
  return dict?.[key] ?? EN_DICT[key] ?? fallback ?? key;
}

type PhraseEntry = Record<SupportedLocale, string>;

const PHRASE_ENTRIES: ReadonlyArray<[string, Partial<PhraseEntry>]> = [
  // Navigation & section headings
  ['Dashboard', { bem: 'Icintamba', nya: 'Tsamba Loyamba', toi: 'Cintamba', sn: 'Peji Rekutama', fr: 'Tableau de bord' }],
  ['Social Hub', { bem: 'Abanandi', nya: 'Anzanu', toi: 'Balongwe', sn: 'Shamwari', fr: 'Espace social' }],
  ['Lecturer Marketplace', { bem: 'Bakafundisha', nya: 'Aphunzitsi', toi: 'Bamayiisyi', sn: 'Varairidzi', fr: 'Enseignants' }],
  ['File Hub', { bem: 'Amafayelo', nya: 'Mafayilo', toi: 'Mafayilo', sn: 'Mafaira', fr: 'Bibliothèque' }],
  ['Video Hub', { bem: 'Amavidiyo', nya: 'Mavidiyo', toi: 'Mavidiyo', sn: 'Mavhidhiyo', fr: 'Vidéos' }],
  ['Exam Folder & Quizlets', { bem: 'Ifyabwesha & Quizlets', nya: 'Mayeso & Quizlets', toi: 'Mabuzyo & Quizlets', sn: 'Bvunzo & Quizlets', fr: 'Dossier examens' }],
  ['Practice Exams', { bem: 'Imishapo ya Mashindano', nya: 'Mayeso Oyeseza', toi: 'Mabuzyo Akusoleka', sn: 'Bvunzo Dzokudzidzira', fr: 'Examens blancs' }],
  ['Study Calendar', { bem: 'Kalenda ya Masambililo', nya: 'Kalendala Yophunzira', toi: 'Kalenda Yakuzya', sn: 'Karenda Yekudzidza', fr: 'Calendrier' }],
  ['Reminders', { bem: 'Ifibukisho', nya: 'Zokumbutsa', toi: 'Zyeezyanyo', sn: 'Zviyeuchidzo', fr: 'Rappels' }],
  ['Research', { bem: 'Ukufwailisha', nya: 'Kafukufuku', toi: 'Kuvwuntauzya', sn: 'Tsvakurudzo', fr: 'Recherche' }],
  ['Short Courses', { bem: 'Amasambililo Ayepi', nya: 'Maphunziro Aafupi', toi: 'Zyiisyo Zifwifwi', sn: 'Zvidzidzo Zvipfupi', fr: 'Cours courts' }],
  ['Course Studio', { bem: 'Cikuto ca Masambililo', nya: 'Malo Opangira Maphunziro', toi: 'Cikuto Cakuyisya', sn: 'Chitoro cheZvidzidzo', fr: 'Studio de cours' }],
  ['Teaching & Ledger', { bem: 'Ukufundisha & Indalama', nya: 'Kuphunzitsa & Ndalama', toi: 'Kuyiisya & Mali', sn: 'Kudzidzisa & Mari', fr: 'Enseignement' }],
  ['Upload Resource', { bem: 'Tuma Icitabo', nya: 'Ikani Zolemba', toi: 'Tuma Zyakubala', sn: 'Isa Zvinyorwa', fr: 'Importer' }],
  ['Upload Study Material', { bem: 'Tuma Ifyakusambilila', nya: 'Ikani Zophunzira', toi: 'Tuma Zyakubala', sn: 'Isa Zvekudzidza', fr: 'Importer un document' }],
  ['Upload Material', { bem: 'Tuma Icitabo', nya: 'Ikani Zolemba', toi: 'Tuma Zyakubala', sn: 'Isa Zvinyorwa', fr: 'Importer' }],
  ['Payments & Receipts', { bem: 'Imalilo & Amarisiti', nya: 'Malipiro & Malisiti', toi: 'Kubbadala & Malisiti', sn: 'Kubhadhara & Marisiti', fr: 'Paiements et reçus' }],
  ['Payments & Manual Verification', { bem: 'Imalilo & Ukushininkisha', nya: 'Malipiro & Kutsimikizira', toi: 'Kubbadala & Kusinizya', sn: 'Kubhadhara & Kusimbisa', fr: 'Paiements et vérification' }],
  ['Lecturer Profile', { bem: 'Ifilolwa fya Kafundisha', nya: 'Mbiri ya Mphunzitsi', toi: 'Makani a Bamayiisyi', sn: 'Nhoroondo yeMurairidzi', fr: 'Profil enseignant' }],
  ['Academic Profile', { bem: 'Ifilolwa fyandi', nya: 'Mbiri Yanga', toi: 'Makani Aangu', sn: 'Nhoroondo Yangu', fr: 'Profil académique' }],
  ['Admin Portal', { bem: 'Umutungulushi', nya: 'Utsogoleri', toi: 'Bwami', sn: 'Hutongi', fr: 'Administration' }],

  // Header / Shell / Actions
  ['Sign Out', { bem: 'Fuma', nya: 'Tulukani', toi: 'Zwa', sn: 'Buda', fr: 'Déconnexion' }],
  ['Sign out', { bem: 'Fuma', nya: 'Tulukani', toi: 'Zwa', sn: 'Buda', fr: 'Déconnexion' }],
  ['Sign in', { bem: 'Ingila', nya: 'Lowani', toi: 'Njila', sn: 'Pinda', fr: 'Connexion' }],
  ['Sign in to My Scholar', { bem: 'Ingileni mu My Scholar', nya: 'Lowani mu My Scholar', toi: 'Njila mu My Scholar', sn: 'Pinda mu My Scholar', fr: 'Connexion à My Scholar' }],
  ['Continue with Google', { bem: 'Pitilileni na Google', nya: 'Pitirizani ndi Google', toi: 'Zumanana a Google', sn: 'Enderera neGoogle', fr: 'Continuer avec Google' }],
  ['Password', { bem: 'Ishiwi lya nkama', nya: 'Mawu achinsinsi', toi: 'Jwi lyakusisa', sn: 'Pasiwedhi', fr: 'Mot de passe' }],
  ['Username or email address', { bem: 'Ishina nelyo imeli', nya: 'Dzina kapena imelo', toi: 'Zina na imeli', sn: 'Zita kana imeyili', fr: 'Nom d’utilisateur ou e-mail' }],
  ['Browse File Hub', { bem: 'Mona Amafayelo', nya: 'Onani Mafayilo', toi: 'Bona Mafayilo', sn: 'Ona Mafaira', fr: 'Parcourir fichiers' }],
  ['Browse Video Hub', { bem: 'Mona Amavidiyo', nya: 'Onani Mavidiyo', toi: 'Bona Mavidiyo', sn: 'Ona Mavhidhiyo', fr: 'Parcourir vidéos' }],
  ['Install App', { bem: 'Bika App', nya: 'Ikani App', toi: 'Bika App', sn: 'Isa App', fr: 'Installer l’app' }],
  ['Replay Tour', { bem: 'Pitulukeni Ulwendo', nya: 'Onaninso Ulendo', toi: 'Inda Alimwi', sn: 'Dzokorora Rwendo', fr: 'Revoir la visite' }],
  ['Subscribed', { bem: 'Mwalilipila', nya: 'Munalipira', toi: 'Mwakabbadala', sn: 'Wakabhadhara', fr: 'Abonné' }],
  ['Subscribed · ZMW 30/mo', { bem: 'Mwalilipila · ZMW 30/mwe.', nya: 'Munalipira · ZMW 30/mwe.', toi: 'Mwakabbadala · ZMW 30/mwe.', sn: 'Wakabhadhara · ZMW 30/mw.', fr: 'Abonné · ZMW 30/mois' }],
  ['Subscribe · ZMW 30/mo', { bem: 'Lipileni · ZMW 30/mwe.', nya: 'Lipirani · ZMW 30/mwe.', toi: 'Bbadala · ZMW 30/mwe.', sn: 'Bhadhara · ZMW 30/mw.', fr: 'S’abonner · ZMW 30/mois' }],
  ['Renew · ZMW 30/mo', { bem: 'Bwekeshani · ZMW 30/mwe.', nya: 'Konzaninso · ZMW 30/mwe.', toi: 'Sumpula · ZMW 30/mwe.', sn: 'Vandudza · ZMW 30/mw.', fr: 'Renouveler · ZMW 30/mois' }],
  ['Subscribe', { bem: 'Lipileni', nya: 'Lipirani', toi: 'Bbadala', sn: 'Bhadhara', fr: 'S’abonner' }],
  ['Renew', { bem: 'Bwekeshani', nya: 'Konzaninso', toi: 'Sumpula', sn: 'Vandudza', fr: 'Renouveler' }],
  ['Active', { bem: 'Cilimo', nya: 'Ili Gwirabe', toi: 'Cilabezeka', sn: 'Iri Kushanda', fr: 'Actif' }],
  ['Expired', { bem: 'Capwa', nya: 'Yatha', toi: 'Camana', sn: 'Yapera', fr: 'Expiré' }],
  ['Student', { bem: 'Umwanafunzi', nya: 'Wophunzira', toi: 'Sikwiiya', sn: 'Mudzidzi', fr: 'Étudiant' }],
  ['Lecturer', { bem: 'Kafundisha', nya: 'Mphunzitsi', toi: 'Mumayiisyi', sn: 'Murairidzi', fr: 'Enseignant' }],
  ['Admin · Unlimited', { bem: 'Admin · Umutende', nya: 'Admin · Zopanda Malire', toi: 'Admin · Katakwe Magolelo', sn: 'Admin · Zvisina Muganhu', fr: 'Admin · Illimité' }],

  // Subscription Detail Labels & Descriptions (Dashboard Card 3!)
  ['Admin · Unlimited Access', { bem: 'Admin · Umutende Ukwingila', nya: 'Admin · Kulowa Kopanda Malire', toi: 'Admin · Kunjila Katakwe Magolelo', sn: 'Admin · Kupinda Kusina Muganhu', fr: 'Admin · Accès illimité' }],
  [
    'Unrestricted administrator access across all universities, faculties, hubs, and management tools.',
    {
      bem: 'Ukwingila kwakwaba umupimo ku masukulu yonse, amacikuto, na ifibombelo fya butungulushi.',
      nya: 'Chilolezo chopanda malire pa masukulu onse, maphunziro, ndi zida zotsogolera.',
      toi: 'Kunjila kutakwe magolelo ku zikolo zyoonse, zyiisyo, a zibelesyo zya bwami.',
      sn: 'Mvumo isina muganhu kumayunivhesiti ese, zvitoro, uye maturusi ehutongi.',
      fr: 'Accès administrateur complet à toutes les universités, facultés, espaces et outils de gestion.',
    },
  ],
  ['MyScholar Monthly · ZMW 30/mo', { bem: 'MyScholar ca Mweshi · ZMW 30/mwe.', nya: 'MyScholar cha Mwezi · ZMW 30/mwe.', toi: 'MyScholar ca Mwezi · ZMW 30/mwe.', sn: 'MyScholar cheMwedzi · ZMW 30/mw.', fr: 'MyScholar Mensuel · ZMW 30/mois' }],
  [
    'Monthly access to standard File Hub, Video Hub, Quizlets, Practice Exams, and Kuzipa AI (paid Short Courses & paid study materials require separate payment).',
    {
      bem: 'Ukwingila ca mweshi ku Amafayelo, Amavidiyo, Quizlets, Imishapo, na Kuzipa AI (amasambililo aya kulipila yalafwaikwa imalilo imbi).',
      nya: 'Kulowa kwa mwezi ku Mafayilo, Mavidiyo, Quizlets, Mayeso, ndi Kuzipa AI (maphunziro olipira amafuna malipiro apadera).',
      toi: 'Kunjila kwa mwezi ku Mafayilo, Mavidiyo, Quizlets, Mabuzyo, a Kuzipa AI (zyiisyo zyakubbadala zilabbadalwa pale).',
      sn: 'Kupinda kwemwedzi kuMafaira, Mavhidhiyo, Quizlets, Bvunzo, neKuzipa AI (zvidzidzo zvekubhadhara zvinoda imwe mari).',
      fr: 'Accès mensuel aux fichiers, vidéos, quizlets, examens blancs et Kuzipa IA (les cours courts et documents payants se règlent séparément).',
    },
  ],
  [
    'Full access during your 7-day free trial, then ZMW 30/month.',
    {
      bem: 'Ukwingila konse mu nshiku 7 sha cesho, epali ZMW 30/mweshi.',
      nya: 'Kulowa konse m’masiku 7 oyesa, kenako ZMW 30/mwezi.',
      toi: 'Kunjila koonse mu mazuba 7 akusoleka, mpoonya ZMW 30/mwezi.',
      sn: 'Kupinda kwese mumazuva 7 ekuedza, zvino ZMW 30/mwedzi.',
      fr: 'Accès complet pendant votre essai gratuit de 7 jours, puis ZMW 30/mois.',
    },
  ],
  ['Expired / Renew', { bem: 'Capwa / Bwekeshani', nya: 'Yatha / Konzaninso', toi: 'Camana / Sumpula', sn: 'Yapera / Vandudza', fr: 'Expiré / Renouveler' }],
  ['Trial Ended', { bem: 'Icesho Capwa', nya: 'Kuyesa Kwatha', toi: 'Kusoleka Kwamana', sn: 'Kuedza Kwapera', fr: 'Essai terminé' }],
  ['Expired / Renew — ZMW 30/mo Required', { bem: 'Capwa — ZMW 30/mweshi Cilefwaikwa', nya: 'Yatha — ZMW 30/mwezi Ikufunika', toi: 'Camana — ZMW 30/mwezi Cilayandika', sn: 'Yapera — ZMW 30/mwedzi Inodiwa', fr: 'Expiré — ZMW 30/mois requis' }],
  ['Trial Ended — ZMW 30/mo Required', { bem: 'Icesho Capwa — ZMW 30/mweshi Cilefwaikwa', nya: 'Kuyesa Kwatha — ZMW 30/mwezi Ikufunika', toi: 'Kusoleka Kwamana — ZMW 30/mwezi Cilayandika', sn: 'Kuedza Kwapera — ZMW 30/mwedzi Inodiwa', fr: 'Essai terminé — ZMW 30/mois requis' }],
  ['Access Revoked — Renew (ZMW 30/mo)', { bem: 'Ukwingila Kwafumishiwa — Bwekeshani (ZMW 30/mwe.)', nya: 'Chilolezo Chachotsedwa — Konzaninso (ZMW 30/mwe.)', toi: 'Kunjila Kwakagwisyigwa — Sumpula (ZMW 30/mwe.)', sn: 'Mvumo Yabviswa — Vandudza (ZMW 30/mw.)', fr: 'Accès révoqué — Renouveler (ZMW 30/mois)' }],
  [
    'Your subscription or 7-day trial has expired. Renew for ZMW 30/month to restore standard hubs. Purchased short courses, materials, and tuition remain unlocked.',
    {
      bem: 'Imalilo yenu nelyo icesho ca nshiku 7 capwa. Bwekeshani ku ZMW 30/mweshi. Ifyo mwashitile fili cimo.',
      nya: 'Malipiro anu kapena kuyesa kwa masiku 7 kwatha. Konzaninso pa ZMW 30/mwezi. Zomwe munagula zikadalipo.',
      toi: 'Kubbadala kwako na kusoleka kwakazuba 7 kwamana. Sumpula a ZMW 30/mwezi. Nzyowakaula zicijulide.',
      sn: 'Kubhadhara kwako kana kuedza kwemazuva 7 kwapera. Vandudza neZMW 30/mwedzi. Zvawakatenga zvinoramba zvakavhurika.',
      fr: 'Votre abonnement ou essai de 7 jours a expiré. Renouvelez pour ZMW 30/mois. Vos achats restent accessibles.',
    },
  ],
  [
    'Your subscription payment was refunded or revoked. Renew for ZMW 30/month to restore standard hubs. One-time purchases you own remain unlocked.',
    {
      bem: 'Imalilo yenu yabwekeshiwa. Bwekeshani ku ZMW 30/mweshi. Ifyo mwashitile fili cimo.',
      nya: 'Malipiro anu anabwezedwa. Konzaninso pa ZMW 30/mwezi. Zomwe munagula zikadalipo.',
      toi: 'Kubbadala kwako kwakaboola. Sumpula a ZMW 30/mwezi. Nzyowakaula zicijulide.',
      sn: 'Kubhadhara kwako kwakadzorerwa. Vandudza neZMW 30/mwedzi. Zvawakatenga zvinoramba zvakavhurika.',
      fr: 'Votre paiement a été remboursé ou révoqué. Renouvelez pour ZMW 30/mois. Vos achats restent accessibles.',
    },
  ],

  // Dashboard Hub Cards, Analytics Board & Recent Materials
  ['File Hub Materials', { bem: 'Ifya mu Mafayelo', nya: 'Zolemba za Mafayilo', toi: 'Zyakubala mu Mafayilo', sn: 'Zvekudzidza muMafaira', fr: 'Documents' }],
  ['Course handouts, past papers, and reading guides.', { bem: 'Ifitabo fya masambililo, ifyabwesha, na ifyakubelenga.', nya: 'Zolemba za maphunziro, mayeso akale, ndi zitsogozo.', toi: 'Mabbuku a zyiisyo, mabuzyo akale, a zyakubala.', sn: 'Zvinyorwa zvezvidzidzo, mapepa akare, nemirairidzo.', fr: 'Supports de cours, annales et guides de lecture.' }],
  ['Video Hub Lectures', { bem: 'Amavidiyo ya Masambililo', nya: 'Mavidiyo a Maphunziro', toi: 'Mavidiyo a Zyiisyo', sn: 'Mavhidhiyo eZvidzidzo', fr: 'Cours vidéo' }],
  ['Recorded lectures, worked tutorials, and lab walkthroughs.', { bem: 'Amavidiyo ya bakafundisha, amasambililo, na imibombele.', nya: 'Mavidiyo ophunzitsa, zitsanzo, ndi ntchito za labu.', toi: 'Mavidiyo a bamayiisyi, zyiisyo, a milimo ya labu.', sn: 'Mavhidhiyo evarairidzi, zvidzidzo, nemabasa elab.', fr: 'Cours enregistrés, travaux dirigés et démos pratiques.' }],
  ['Kuzipa AI Study Assistant', { bem: 'Kuzipa AI Umutandizyi', nya: 'Kuzipa AI Wothandiza', toi: 'Kuzipa AI Mugwasyi', sn: 'Kuzipa AI Mubatsiri', fr: 'Assistant d’étude Kuzipa IA' }],
  ['Real Study & Academic Analytics Board', { bem: 'Icishibilo ca Masambililo', nya: 'Chithunzi cha Maphunziro', toi: 'Ciboni ca Kuvwuntauzya', sn: 'Bhodhi reOngororo yeKudzidza', fr: 'Tableau d’analyse académique' }],
  [
    'Live metrics computed from your saved practice exams, short course enrollments, weekly study plan, and hub resources.',
    {
      bem: 'Impendwa ishakwama ku mishapo yenu, amasambililo, icipango ca mulungu, na amafayelo.',
      nya: 'Ziwerengero zochokera ku mayeso anu, maphunziro, ndondomeko ya sabata, ndi mafayilo.',
      toi: 'Mibalilo yizwa ku mabuzyo ako, zyiisyo, mulongo wa nvwiki, a mafayilo.',
      sn: 'Nhamba dzinobva kubvunzo dzako, zvidzidzo, hurongwa hwevhiki, nemafaira.',
      fr: 'Indicateurs en direct calculés à partir de vos examens blancs, cours courts, planning hebdomadaire et ressources.',
    },
  ],
  ['Practice Avg Score', { bem: 'Amasikolo ya Pakati', nya: 'Mulingo wa Pakati', toi: 'Mpuwo ya Akati', sn: 'Chikamu chePakati', fr: 'Score moyen' }],
  ['No practice attempts recorded yet', { bem: 'Tapali imishapo ili yose', nya: 'Palibe mayeso panobe', toi: 'Kunyina mabuzyo asika', sn: 'Hapana bvunzo dzanyorwa', fr: 'Aucune tentative enregistrée' }],
  ['Short Course Progress', { bem: 'Imilimo ya Masambililo', nya: 'Kupita kwa Maphunziro', toi: 'Kuya Aantambo', sn: 'Kufambira Mberi kweZvidzidzo', fr: 'Progression des cours' }],
  ['Weekly Study Plan', { bem: 'Icipango ca Mulungu', nya: 'Ndondomeko ya Sabata', toi: 'Mulongo wa Nvwiki', sn: 'Hurongwa hweVhiki', fr: 'Plan hebdomadaire' }],
  ['No study sessions logged this week', { bem: 'Tapali amasambililo uno mulungu', nya: 'Palibe maphunziro sabata ino', toi: 'Kunyina zyiisyo mvwiki ino', sn: 'Hapana kudzidza kwanyorwa vhiki ino', fr: 'Aucune session cette semaine' }],
  ['Library & Contributions', { bem: 'Amafayelo & Ifyo Mwatumile', nya: 'Mafayilo & Zothandiza', toi: 'Mafayilo & Zyakutuma', sn: 'Raibhurari & Zvawakaisa', fr: 'Bibliothèque et contributions' }],
  ['Assessments Completed', { bem: 'Imishapo Yapwa', nya: 'Mayeso Omalizidwa', toi: 'Mabuzyo Aamana', sn: 'Bvunzo Dzapera', fr: 'Évaluations terminées' }],
  ['Library & Course Events', { bem: 'Ifya mu Mafayelo & Masambililo', nya: 'Mafayilo & Maphunziro', toi: 'Mafayilo & Zyiisyo', sn: 'Raibhurari neZvidzidzo', fr: 'Événements bibliothèque & cours' }],
  ['Daily Avg Score (%)', { bem: 'Amasikolo ya Bushiku (%)', nya: 'Mulingo wa Tsiku (%)', toi: 'Mpuwo ya Buzuba (%)', sn: 'Chikamu cheZuva (%)', fr: 'Score moyen quotidien (%)' }],
  [
    'Complete practice quizzes, enroll in short courses, or log weekly study sessions to populate your activity timeline.',
    {
      bem: 'Pwishani imishapo, ingileni mu masambililo, nelyo lembeni icipango ca mulungu.',
      nya: 'Malizani mayeso, lembetsani maphunziro, kapena lembani ndondomeko ya sabata.',
      toi: 'Mana mabuzyo, njila mu zyiisyo, na lemba mulongo wa nvwiki.',
      sn: 'Pedza bvunzo, nyoresa zvidzidzo, kana nyora hurongwa hwevhiki.',
      fr: 'Terminez des quiz, inscrivez-vous à des cours courts ou planifiez vos révisions pour remplir ce graphique.',
    },
  ],
  ['Take Practice Exam', { bem: 'Cita Ishindano', nya: 'Chitani Mayeso', toi: 'Cita Mabuzyo', sn: 'Tora Bvunzo', fr: 'Passer un examen blanc' }],
  ['Log Study Plan', { bem: 'Lemba Icipango', nya: 'Lembani Ndondomeko', toi: 'Lemba Mulongo', sn: 'Nyora Hurongwa', fr: 'Planifier une session' }],
  ['Browse Short Courses', { bem: 'Mona Amasambililo', nya: 'Onani Maphunziro', toi: 'Bona Zyiisyo', sn: 'Ona Zvidzidzo', fr: 'Voir les cours courts' }],
  ['Course Breakdown (Real Records)', { bem: 'Amasambililo Yonse', nya: 'Zotsatira za Maphunziro', toi: 'Zyiisyo Zyoonse', sn: 'Zvitsauko zveZvidzidzo', fr: 'Répartition par cours' }],
  ['Edit Saved Courses', { bem: 'Alula Amasambililo', nya: 'Sinthani Maphunziro', toi: 'Sandula Zyiisyo', sn: 'Shandura Zvidzidzo', fr: 'Modifier mes cours' }],
  [
    'Add your courses in Profile or complete an assessment to track course-by-course performance here.',
    {
      bem: 'Lundani amasambililo yenu mu Filolwa nelyo pwishani ishapo.',
      nya: 'Onjezani maphunziro anu mu Mbiri kapena malizani mayeso.',
      toi: 'Yungizya zyiisyo mu Makani na mana mabuzyo.',
      sn: 'Wedzera zvidzidzo zvako muNhoroondo kana pedza bvunzo.',
      fr: 'Ajoutez vos cours dans votre profil ou terminez un examen pour suivre vos progrès ici.',
    },
  ],
  ['Next Exam Countdown', { bem: 'Ishindano Lileesa', nya: 'Mayeso Akubwera', toi: 'Mabuzyo Aaboola', sn: 'Bvunzo Inotevera', fr: 'Prochain examen' }],
  ['No upcoming exams scheduled in Study Calendar yet.', { bem: 'Tapali ishindano lileesa mu Kalenda.', nya: 'Palibe mayeso pa Kalendala panobe.', toi: 'Kunyina mabuzyo mu Kalenda.', sn: 'Hapana bvunzo dzakaiswa muKarenda.', fr: 'Aucun examen prévu dans le calendrier.' }],
  ['Recent Study Materials', { bem: 'Ifyakusambilila Fya Nomba', nya: 'Zophunzira Zatsopano', toi: 'Zyakubala Zino', sn: 'Zvekudzidza Zvitsva', fr: 'Documents récents' }],
  ['No materials matched your saved courses yet', { bem: 'Tapali ifyakusambilila fyashininkishiwa', nya: 'Palibe zolemba za maphunziro anu', toi: 'Kunyina zyakubala zyasika', sn: 'Hapana zvekudzidza zvinowirirana', fr: 'Aucun document ne correspond à vos cours' }],
  ['No study materials published yet', { bem: 'Tapali ifyakusambilila fyalembwa', nya: 'Palibe zolemba zinafalitsidwa', toi: 'Kunyina zyakubala zyapegwa', sn: 'Hapana zvekudzidza zvakaiswa', fr: 'Aucun document publié pour l’instant' }],
  [
    'Switch to All Materials above to browse the full library, or add courses in your Profile.',
    {
      bem: 'Pitulukeni ku Fyonse pa mulu nelyo lundani amasambililo mu Filolwa.',
      nya: 'Pitani pa Zonse pamwamba kapena onjezani maphunziro mu Mbiri.',
      toi: 'Inda ku Zyoonse atala na yungizya zyiisyo mu Makani.',
      sn: 'Chinja kuZvose pamusoro kana wedzera zvidzidzo muNhoroondo.',
      fr: 'Affichez tous les documents ci-dessus ou ajoutez vos cours dans votre profil.',
    },
  ],
  [
    'Approved files and video lectures will appear here automatically as they are added.',
    {
      bem: 'Amafayelo na amavidiyo ayasuminishiwa yalamoneka pano.',
      nya: 'Mafayilo ndi mavidiyo ovomerezeka adzaoneka apa.',
      toi: 'Mafayilo a mavidiyo azuminwa ayoolibonya aawa.',
      sn: 'Mafaira nemavhidhiyo akatenderwa achangooneka pano.',
      fr: 'Les fichiers et cours vidéo approuvés apparaîtront automatiquement ici.',
    },
  ],
  ['Show All Materials', { bem: 'Langa Fyonse', nya: 'Onetsani Zonse', toi: 'Tondezya Zyoonse', sn: 'Ratidza Zvose', fr: 'Tout afficher' }],
  ['Uploaded Video', { bem: 'Ividiyo Lyatumwa', nya: 'Vidiyo Yoikidwa', toi: 'Vhidiyo Yatumwa', sn: 'Vhidhiyo Yakaiswa', fr: 'Vidéo importée' }],
  ['Uploaded File', { bem: 'Ifayelo Lyatumwa', nya: 'Fayilo Yoikidwa', toi: 'Fayilo Yatumwa', sn: 'Faira Rakaiswa', fr: 'Fichier importé' }],
  ['Video Lecture', { bem: 'Isambililo lya Vidiyo', nya: 'Phunziro la Vidiyo', toi: 'Cyiisyo ca Vhidiyo', sn: 'Chidzidzo cheVhidhiyo', fr: 'Cours vidéo' }],
  ['Study File', { bem: 'Ifayelo lya Masambililo', nya: 'Fayilo Yophunzira', toi: 'Fayilo Yakuzya', sn: 'Faira reKudzidza', fr: 'Document d’étude' }],
  ['Loading…', { bem: 'Cileisuka…', nya: 'Ikukonzeka…', toi: 'Cilajula…', sn: 'Kuri kuvhura…', fr: 'Chargement…' }],

  // Common Buttons & Controls
  ['Refresh', { bem: 'Bwekeshani', nya: 'Tsitsimutsani', toi: 'Bwezya', sn: 'Vandudza', fr: 'Actualiser' }],
  ['Save', { bem: 'Sunga', nya: 'Sungani', toi: 'Bamba', sn: 'Chengetedza', fr: 'Enregistrer' }],
  ['Save Changes', { bem: 'Sunga Ifyapilulwa', nya: 'Sungani Zosintha', toi: 'Bamba Zyasanduka', sn: 'Chengetedza Shanduko', fr: 'Enregistrer les modifications' }],
  ['Saving…', { bem: 'Cilesungwa…', nya: 'Ikusunga…', toi: 'Cilabamba…', sn: 'Kuri kuchengetedza…', fr: 'Enregistrement…' }],
  ['Cancel', { bem: 'Leka', nya: 'Lekani', toi: 'Leka', sn: 'Kanzura', fr: 'Annuler' }],
  ['Delete', { bem: 'Futa', nya: 'Fufutani', toi: 'Gwisya', sn: 'Bvisa', fr: 'Supprimer' }],
  ['Remove', { bem: 'Fumya', nya: 'Chotsani', toi: 'Gwisya', sn: 'Bvisa', fr: 'Retirer' }],
  ['Edit', { bem: 'Alula', nya: 'Sinthani', toi: 'Sandula', sn: 'Shandura', fr: 'Modifier' }],
  ['Add', { bem: 'Lunda', nya: 'Onjezani', toi: 'Yungizya', sn: 'Wedzera', fr: 'Ajouter' }],
  ['Open', { bem: 'Isula', nya: 'Tsegulani', toi: 'Jula', sn: 'Vhura', fr: 'Ouvrir' }],
  ['Open File', { bem: 'Isula Ifayelo', nya: 'Tsegulani Fayilo', toi: 'Jula Fayilo', sn: 'Vhura Faira', fr: 'Ouvrir le fichier' }],
  ['Open Link', { bem: 'Isula Link', nya: 'Tsegulani Link', toi: 'Jula Link', sn: 'Vhura Link', fr: 'Ouvrir le lien' }],
  ['Open Resource', { bem: 'Isula Icitabo', nya: 'Tsegulani', toi: 'Jula', sn: 'Vhura', fr: 'Ouvrir la ressource' }],
  ['Open File Hub', { bem: 'Isula Amafayelo', nya: 'Tsegulani Mafayilo', toi: 'Jula Mafayilo', sn: 'Vhura Mafaira', fr: 'Ouvrir la bibliothèque' }],
  ['Open Video Hub', { bem: 'Isula Amavidiyo', nya: 'Tsegulani Mavidiyo', toi: 'Jula Mavidiyo', sn: 'Vhura Mavhidhiyo', fr: 'Ouvrir les vidéos' }],
  ['Open Study Calendar', { bem: 'Isula Kalenda', nya: 'Tsegulani Kalendala', toi: 'Jula Kalenda', sn: 'Vhura Karenda', fr: 'Ouvrir le calendrier' }],
  ['Open Kuzipa AI', { bem: 'Isula Kuzipa AI', nya: 'Tsegulani Kuzipa AI', toi: 'Jula Kuzipa AI', sn: 'Vhura Kuzipa AI', fr: 'Ouvrir Kuzipa IA' }],
  ['Open Lecturer Profile', { bem: 'Isula Ifilolwa', nya: 'Tsegulani Mbiri', toi: 'Jula Makani', sn: 'Vhura Nhoroondo', fr: 'Ouvrir profil enseignant' }],
  ['Open Practice Exam', { bem: 'Isula Ishindano', nya: 'Tsegulani Mayeso', toi: 'Jula Mabuzyo', sn: 'Vhura Bvunzo', fr: 'Ouvrir l’examen blanc' }],
  ['View File Hub', { bem: 'Mona Amafayelo', nya: 'Onani Mafayilo', toi: 'Bona Mafayilo', sn: 'Ona Mafaira', fr: 'Voir la bibliothèque' }],
  ['View in File Hub', { bem: 'Mona mu Mafayelo', nya: 'Onani mu Mafayilo', toi: 'Bona mu Mafayilo', sn: 'Ona muMafaira', fr: 'Voir dans les fichiers' }],
  ['Open in Video Hub', { bem: 'Isula mu Mavidiyo', nya: 'Tsegulani mu Mavidiyo', toi: 'Jula mu Mavidiyo', sn: 'Vhura muMavhidhiyo', fr: 'Ouvrir dans les vidéos' }],
  ['View Profile', { bem: 'Mona Ifilolwa', nya: 'Onani Mbiri', toi: 'Bona Makani', sn: 'Ona Nhoroondo', fr: 'Voir le profil' }],
  ['View Full', { bem: 'Mona Fyonse', nya: 'Onani Zonse', toi: 'Bona Zyoonse', sn: 'Ona Zvose', fr: 'Voir tout' }],
  ['View / Download', { bem: 'Mona / Kopolola', nya: 'Onani / Koperani', toi: 'Bona / Kopolola', sn: 'Ona / Dhaunirodha', fr: 'Voir / Télécharger' }],
  ['Open / Download', { bem: 'Isula / Kopolola', nya: 'Tsegulani / Koperani', toi: 'Jula / Kopolola', sn: 'Vhura / Dhaunirodha', fr: 'Ouvrir / Télécharger' }],
  ['Dismiss', { bem: 'Fumya', nya: 'Chotsani', toi: 'Gwisya', sn: 'Bvisa', fr: 'Fermer' }],
  ['Close', { bem: 'Isala', nya: 'Tsekani', toi: 'Jala', sn: 'Vhara', fr: 'Fermer' }],
  ['Retry', { bem: 'Eshani Nakabili', nya: 'Yesaninso', toi: 'Sola Alimwi', sn: 'Edza Zvakare', fr: 'Réessayer' }],
  ['Retry Search', { bem: 'Fwayani Nakabili', nya: 'Fufuzaninso', toi: 'Yandaula Alimwi', sn: 'Tsvaga Zvakare', fr: 'Relancer la recherche' }],
  ['Retry search', { bem: 'Fwayani Nakabili', nya: 'Fufuzaninso', toi: 'Yandaula Alimwi', sn: 'Tsvaga Zvakare', fr: 'Relancer la recherche' }],
  ['Accept', { bem: 'Sumineni', nya: 'Landirani', toi: 'Zumina', sn: 'Bvuma', fr: 'Accepter' }],
  ['Decline', { bem: 'Kaneni', nya: 'Kanani', toi: 'Kaka', sn: 'Ramba', fr: 'Refuser' }],
  ['Share', { bem: 'Abana', nya: 'Gawani', toi: 'Abana', sn: 'Govera', fr: 'Partager' }],
  ['Message', { bem: 'Amashiwi', nya: 'Uthenga', toi: 'Mulumbe', sn: 'Meseji', fr: 'Message' }],
  ['Send', { bem: 'Tuma', nya: 'Tumizani', toi: 'Tuma', sn: 'Tumira', fr: 'Envoyer' }],
  ['Search', { bem: 'Fwaya', nya: 'Fufuzani', toi: 'Yandaula', sn: 'Tsvaga', fr: 'Rechercher' }],
  ['New Chat', { bem: 'Ukulanshanya Kupya', nya: 'Cheza Chatsopano', toi: 'Kubandika Kupya', sn: 'Hurukuro Itsva', fr: 'Nouvelle discussion' }],
  ['Recent Chats', { bem: 'Amalanshanya Aya Nomba', nya: 'Macheza Atsopano', toi: 'Zyakubandika Zino', sn: 'Hurukuro Dzazvino', fr: 'Discussions récentes' }],
  ['Stop', { bem: 'Leka', nya: 'Imani', toi: 'Ima', sn: 'Mira', fr: 'Arrêter' }],
  ['Listen', { bem: 'Kutika', nya: 'Mverani', toi: 'Swiilila', sn: 'Teerera', fr: 'Écouter' }],
  ['Speak', { bem: 'Landa', nya: 'Yankhulani', toi: 'Amba', sn: 'Taura', fr: 'Parler' }],
  ['Live Voice', { bem: 'Ishiwi', nya: 'Mawu', toi: 'Ijwi', fr: 'Voix en direct' }],
  ['Web Search', { bem: 'Ukufwaya pa Web', nya: 'Fufuzani pa Web', toi: 'Yandaula pa Web', sn: 'Kutsvaga paWeb', fr: 'Recherche Web' }],
  ['All Categories', { bem: 'Ifipimo Fyonse', nya: 'Magulu Onse', toi: 'Zibela Zyoonse', sn: 'Mapoka Ese', fr: 'Toutes catégories' }],
  ['All Years', { bem: 'Imyaka Yonse', nya: 'Zaka Zonse', toi: 'Myaka Yoonse', sn: 'Makore Ese', fr: 'Toutes années' }],
  ['All Courses', { bem: 'Amasambililo Yonse', nya: 'Maphunziro Onse', toi: 'Zyiisyo Zyoonse', sn: 'Zvidzidzo Zvose', fr: 'Tous les cours' }],
  ['All Methodologies', { bem: 'Inshila Shonse', nya: 'Njira Zonse', toi: 'Nzila Zyoonse', sn: 'Nzira Dzose', fr: 'Toutes méthodologies' }],
  ['Friends', { bem: 'Abanandi', nya: 'Anzanu', toi: 'Balongwe', sn: 'Shamwari', fr: 'Amis' }],
  ['Pending', { bem: 'Cilelinda', nya: 'Chikuyembekezera', toi: 'Cilalinda', sn: 'Chiri Kumirira', fr: 'En attente' }],
  ['Pending Approval', { bem: 'Cilelinda Ukusuminishiwa', nya: 'Chikuyembekezera Chilolezo', toi: 'Cilalinda Kuzuminwa', sn: 'Chiri Kumirira Mvumo', fr: 'En attente de validation' }],
  ['Rejected', { bem: 'Cakanwa', nya: 'Chakanidwa', toi: 'Cakakwa', sn: 'Chakarambwa', fr: 'Refusé' }],
  ['Verified Lecturer', { bem: 'Kafundisha Wasuminishiwa', nya: 'Mphunzitsi Wotsimikizika', toi: 'Mumayiisyi Usinizidwe', sn: 'Murairidzi Akatenderwa', fr: 'Enseignant vérifié' }],
  ['Verified Guide', { bem: 'Umungululi Wasuminishiwa', nya: 'Mtsogoleri Wotsimikizika', toi: 'Musololi Usinizidwe', sn: 'Mutungamiri Akatenderwa', fr: 'Directeur vérifié' }],
  ['Assigned', { bem: 'Nasontwa', nya: 'Wapatsidwa', toi: 'Wasolwa', sn: 'Akaiswa', fr: 'Assigné' }],
  ['External Link', { bem: 'Link ya pa Nse', nya: 'Link ya Kunja', toi: 'Link ya Anze', sn: 'Link yeKunze', fr: 'Lien externe' }],
  ['Notes', { bem: 'Ifyalembwa', nya: 'Zolemba', toi: 'Zyakulemba', sn: 'Zvinyorwa', fr: 'Notes' }],
  ['Duration', { bem: 'Inshita', nya: 'Nthawi', toi: 'Ciindi', fr: 'Durée' }],
  ['Department', { bem: 'Icikanga', nya: 'Dipatimenti', toi: 'Cikungu', sn: 'Dhipatimendi', fr: 'Département' }],
  ['Institution', { bem: 'Isukulu', nya: 'Sukulu', toi: 'Cikolo', sn: 'Chikoro', fr: 'Établissement' }],
  ['Self-Employed', { bem: 'Ndeibombela', nya: 'Ndimagwira Ndekha', toi: 'Ndilabeleka Endike', sn: 'Ndinozvishandira', fr: 'Indépendant' }],
  ['University not set', { bem: 'Isukulu Talibikwa', nya: 'Sukulu Sinakhazikitsidwe', toi: 'Cikolo Tacibikidwe', sn: 'Yunivhesiti haisati yaiswa', fr: 'Université non définie' }],
  ['Program not set', { bem: 'Isambililo Talibikwa', nya: 'Phunziro Sinakhazikitsidwe', toi: 'Cyiisyo Tacibikidwe', sn: 'Chirongwa hachisati chaiswa', fr: 'Programme non défini' }],

  // Calendar & Reminders
  ['Weekly Topic Review', { bem: 'Ukupituluka Imilandu', nya: 'Kubwereza Mitu', toi: 'Kubona Mitwe', sn: 'Ongororo yeMisoro yeVhiki', fr: 'Révision de la semaine' }],
  ['Add Topic', { bem: 'Lunda Umulandu', nya: 'Onjezani Mutu', toi: 'Yungizya Mutwe', sn: 'Wedzera Musoro', fr: 'Ajouter un sujet' }],
  ['Exam Countdown Alert', { bem: 'Icibukisho ca Ishindano', nya: 'Chenjezo la Mayeso', toi: 'Ceezyanyo ca Mabuzyo', sn: 'Yambiro yeBvunzo', fr: 'Alerte examen' }],
  ['Custom Study Reminder', { bem: 'Icibukisho Cenu', nya: 'Chikumbutso Chanu', toi: 'Ceezyanyo Cako', sn: 'Chiyeuchidzo Chako', fr: 'Rappel personnalisé' }],
  ['Schedule Email Reminder', { bem: 'Bika Icibukisho ca Imeli', nya: 'Ikani Chikumbutso cha Imelo', toi: 'Bika Ceezyanyo ca Imeli', sn: 'Ronga Chiyeuchidzo cheImeyili', fr: 'Planifier un rappel e-mail' }],
  ['Registered Reminder Email', { bem: 'Imeli ya Fibukisho', nya: 'Imelo ya Zokumbutsa', toi: 'Imeli ya Zyeezyanyo', sn: 'Imeyili yeZviyeuchidzo', fr: 'E-mail de rappel' }],
  ['Email Only', { bem: 'Imeli Fye', nya: 'Imelo Yokha', toi: 'Imeli Buyo', sn: 'Imeyili Chete', fr: 'E-mail uniquement' }],
  ['In-App Only', { bem: 'Mu App Fye', nya: 'Mu App Mokha', toi: 'Mu App Buyo', sn: 'MuApp Chete', fr: 'Dans l’application' }],
  ['Saved in-app', { bem: 'Casungwa mu App', nya: 'Chasungidwa mu App', toi: 'Cabambwa mu App', sn: 'Zvakachengetwa muApp', fr: 'Enregistré dans l’app' }],
  ['Default Channel:', { bem: 'Inshila:', nya: 'Njira:', toi: 'Nzila:', sn: 'Nzira:', fr: 'Canal par défaut :' }],
  ['No practice attempts yet', { bem: 'Tapali imishapo ili yose', nya: 'Palibe mayeso panobe', toi: 'Kunyina mabuzyo asika', sn: 'Hapana bvunzo dzasvika', fr: 'Aucun examen blanc pour l’instant' }],
  ['No study groups created yet', { bem: 'Tapali utubungwe', nya: 'Palibe magulu panobe', toi: 'Kunyina tubunga', sn: 'Hapana mapoka ekudzidza', fr: 'Aucun groupe d’étude' }],
  ['No posts found in feed', { bem: 'Tapali ifyalembwa', nya: 'Palibe zolemba', toi: 'Kunyina zyakulemba', sn: 'Hapana zvinyorwa', fr: 'Aucune publication' }],

  // Research Workspace
  ['Research Workspace', { bem: 'Ukufwailisha', nya: 'Malo a Kafukufuku', toi: 'Kuvwuntauzya', sn: 'Nzvimbo yeTsvakurudzo', fr: 'Espace Recherche' }],
  [
    'Draft dissertations, theses, and articles with templates, Kuzipa AI methodology design, and vetted lecturer guides.',
    {
      bem: 'Lembeni amasambililo ya dissertation, thesis, na articles na ifipimo, Kuzipa AI, na bakafundisha abasuminishiwa.',
      nya: 'Lembani dissertations, theses, ndi articles ndi zitsanzo, Kuzipa AI, ndi otsogolera ovomerezeka.',
      toi: 'Lemba dissertations, theses, a articles a zitondezyo, Kuzipa AI, a basololi bazuminwa.',
      sn: 'Nyora dissertations, theses, uye articles nemitemplate, Kuzipa AI methodology, uye varairidzi vakatenderwa.',
      fr: 'Rédigez mémoires, thèses et articles avec modèles, conception méthodologique Kuzipa IA et directeurs validés.',
    },
  ],
  ['Projects & Drafts', { bem: 'Imilimo & Amakopya', nya: 'Ntchito & Zolemba', toi: 'Milimo & Zyakulemba', sn: 'Mapurojekiti & Zvinyorwa', fr: 'Projets & Brouillons' }],
  ['Templates', { bem: 'Ifipimo', nya: 'Zitsanzo', toi: 'Zitondezyo', sn: 'Mitemplate', fr: 'Modèles' }],
  ['Methodology Designer', { bem: 'Inshila ya Kufwailisha', nya: 'Njira za Kafukufuku', toi: 'Nzila Zyakuwuntauzya', sn: 'Nzira dzeTsvakurudzo', fr: 'Méthodologie' }],
  ['Dissertation Guides', { bem: 'Batungululi', nya: 'Otsogolera', toi: 'Basololi', sn: 'Vatungamiri', fr: 'Directeurs' }],
  ['Apply as a Guide', { bem: 'Lomba Ubutungululi', nya: 'Lemberani Utsogoleri', toi: 'Kumbila Busololi', sn: 'Nyorera Kutungamira', fr: 'Postuler comme guide' }],
  ['New Project', { bem: 'Umulimo Upaya', nya: 'Ntchito Yatsopano', toi: 'Mulimo Mupya', sn: 'Purojekiti Itsva', fr: 'Nouveau projet' }],
  ['Create Research Project', { bem: 'Panga Umulimo', nya: 'Pangani Ntchito', toi: 'Panga Mulimo', sn: 'Gadzira Purojekiti', fr: 'Créer un projet de recherche' }],
  ['Create Project', { bem: 'Panga Umulimo', nya: 'Pangani Ntchito', toi: 'Panga Mulimo', sn: 'Gadzira Purojekiti', fr: 'Créer le projet' }],
  ['Create First Project', { bem: 'Panga Umulimo Wakubalilapo', nya: 'Pangani Ntchito Yoyamba', toi: 'Panga Mulimo Wakusaanguna', sn: 'Gadzira Purojekiti Yekutanga', fr: 'Créer le premier projet' }],
  ['Project Title', { bem: 'Ishina lya Mulimo', nya: 'Mutu wa Ntchito', toi: 'Zina lya Mulimo', sn: 'Zita rePurojekiti', fr: 'Titre du projet' }],
  ['Document Type', { bem: 'Umusango wa Citabo', nya: 'Mtundu wa Chikalata', toi: 'Musyobo wa Bbeuku', sn: 'Mhando yeChinyorwa', fr: 'Type de document' }],
  ['Dissertation', { bem: 'Dissertation', nya: 'Dissertation', toi: 'Dissertation', sn: 'Dissertation', fr: 'Mémoire' }],
  ['Thesis', { bem: 'Thesis', nya: 'Thesis', toi: 'Thesis', sn: 'Thesis', fr: 'Thèse' }],
  ['Article', { bem: 'Article', nya: 'Article', toi: 'Article', sn: 'Article', fr: 'Article' }],
  ['Save Draft', { bem: 'Sunga Ikopya', nya: 'Sungani', toi: 'Bamba', sn: 'Chengetedza', fr: 'Enregistrer' }],
  ['Copy Draft Text', { bem: 'Kopa Ifyalembwa', nya: 'Koperani Zolemba', toi: 'Kopa Zilembedwe', sn: 'Kopa Zvinyorwa', fr: 'Copier le brouillon' }],
  ['Download Draft', { bem: 'Kopa Draft', nya: 'Tsitsani Draft', toi: 'Tola Draft', sn: 'Dhawunirodha Draft', fr: 'Télécharger le brouillon' }],
  ['Update Question', { bem: 'Alula Icipusho', nya: 'Sinthani Funso', toi: 'Sandula Mubuzyo', sn: 'Vandudza Mubvunzo', fr: 'Mettre à jour la question' }],
  ['Section Title', { bem: 'Ishina lya Ciputulwa', nya: 'Mutu wa Gawo', toi: 'Zina lya Cipaanzya', sn: 'Musoro weChikamu', fr: 'Titre de section' }],
  ['Markdown Content', { bem: 'Amashiwi ya Markdown', nya: 'Zolemba za Markdown', toi: 'Majwi a Markdown', sn: 'Zvinyorwa zveMarkdown', fr: 'Contenu Markdown' }],
  ['Qualitative', { bem: 'Qualitative', nya: 'Qualitative', toi: 'Qualitative', sn: 'Qualitative', fr: 'Qualitative' }],
  ['Quantitative', { bem: 'Quantitative', nya: 'Quantitative', toi: 'Quantitative', sn: 'Quantitative', fr: 'Quantitative' }],
  ['Mixed Methods', { bem: 'Inshila Ishasakanya', nya: 'Njira Zosakaniza', toi: 'Nzila Zisangene', sn: 'Nzira Dzakasanganiswa', fr: 'Méthodes mixtes' }],
  ['Research Methodology', { bem: 'Inshila ya Kufwailisha', nya: 'Njira ya Kafukufuku', toi: 'Nzila Yakuwuntauzya', sn: 'Nzira yeTsvakurudzo', fr: 'Méthodologie de recherche' }],
  ['Assistance Mode', { bem: 'Inshila ya Bwafwilisho', nya: 'Njira ya Thandizo', toi: 'Nzila ya Lugwasyo', sn: 'Nzira yeRubatsiro', fr: 'Mode d’accompagnement' }],
  ['Sampling Strategy', { bem: 'Inshila ya Kusala', nya: 'Njira Yosankha', toi: 'Nzila Yakusala', sn: 'Nzira yeKusarudza', fr: 'Stratégie d’échantillonnage' }],
  ['Data Collection Instruments', { bem: 'Ifibombelo', nya: 'Zida Zosonkhanitsira', toi: 'Zibelesyo', sn: 'Zvishandiso zveKuunganidza', fr: 'Instruments de collecte' }],
  ['Ethical Considerations', { bem: 'Ifya Mibele', nya: 'Makhalidwe Abwino', toi: 'Mulawo a Bubeleke', sn: 'Tsika uye Mitemo', fr: 'Considérations éthiques' }],
  ['Analysis Plan', { bem: 'Icipango ca Kupima', nya: 'Ndondomeko Yopenda', toi: 'Mulongo Wakupima', sn: 'Hurongwa hweKuongorora', fr: 'Plan d’analyse' }],
  ['Save Design Notes', { bem: 'Sunga Amapango', nya: 'Sungani Zolemba', toi: 'Bamba Zyakulemba', sn: 'Chengetedza Zvinyorwa', fr: 'Enregistrer les notes' }],
  ['Generate Starter Drafts with Kuzipa', { bem: 'Pangeni na Kuzipa AI', nya: 'Pangani ndi Kuzipa AI', toi: 'Panga a Kuzipa AI', sn: 'Gadzira neKuzipa AI', fr: 'Générer avec Kuzipa' }],
  ['Project Feedback Thread', { bem: 'Amashiwi ya Mulimo', nya: 'Mauthenga a Ntchito', toi: 'Mulumbe wa Mulimo', sn: 'Mhinduro dzePurojekiti', fr: 'Fil de retours du projet' }],
  ['Apply as a Dissertation Guide', { bem: 'Lomba Ubutungululi', nya: 'Lemberani Utsogoleri', toi: 'Kumbila Busololi', sn: 'Nyorera Kutungamira', fr: 'Postuler comme directeur' }],
  ['Assign to Project', { bem: 'Sonteni ku Mulimo', nya: 'Perekani ku Ntchito', toi: 'Bika ku Mulimo', sn: 'Isa kuPurojekiti', fr: 'Assigner au projet' }],
  ['Send Feedback', { bem: 'Tuma Amashiwi', nya: 'Tumizani Uthenga', toi: 'Tuma Mulumbe', sn: 'Tumira Mhinduro', fr: 'Envoyer' }],
  ['Submit Application', { bem: 'Tuma Ukufwaya', nya: 'Tumizani Fomu', toi: 'Tuma Kukumbila', sn: 'Tumira Chikumbiro', fr: 'Soumettre la candidature' }],
  ['Resubmit Application (Pending)', { bem: 'Tuma Nakabili (Cilelinda)', nya: 'Tumizaninso (Ikuyembekezera)', toi: 'Tuma Alimwi (Cilalinda)', sn: 'Tumira Zvakare (Mirira)', fr: 'Resoumettre (En attente)' }],
  ['Already Approved', { bem: 'Calisuminishiwa', nya: 'Yavomerezedwa Kale', toi: 'Cazuminwa Kale', sn: 'Chakatenderwa Kare', fr: 'Déjà approuvé' }],
  ['Full Name *', { bem: 'Ishina Lyenu *', nya: 'Dzina Lanu *', toi: 'Zina Lyako *', sn: 'Zita Rakazara *', fr: 'Nom complet *' }],
  ['Institution *', { bem: 'Isukulu *', nya: 'Sukulu *', toi: 'Cikolo *', sn: 'Chikoro *', fr: 'Établissement *' }],
  ['Highest Degree *', { bem: 'Digirii *', nya: 'Digiri *', toi: 'Digiri *', sn: 'Dhigirii *', fr: 'Diplôme le plus élevé *' }],
  ['Short Bio', { bem: 'Ifya Buntu Bwenu', nya: 'Mbiri Yachidule', toi: 'Makani Mafwifwi', sn: 'Nhoroondo Pfupi', fr: 'Biographie courte' }],
  ['ORCID or Profile URL', { bem: 'ORCID nelyo URL', nya: 'ORCID kapena URL', toi: 'ORCID na URL', sn: 'ORCID kana URL', fr: 'ORCID ou URL du profil' }],
  ['ORCID / Profile', { bem: 'ORCID / Ifilolwa', nya: 'ORCID / Mbiri', toi: 'ORCID / Makani', sn: 'ORCID / Nhoroondo', fr: 'ORCID / Profil' }],
  ['Use Template in Project', { bem: 'Bomfya Icipimo', nya: 'Gwiritsani Chitsanzo', toi: 'Belesya Citondezyo', sn: 'Shandisa Template', fr: 'Utiliser ce modèle' }],
  ['Create Project First', { bem: 'Panga Umulimo Tandi', nya: 'Pangani Ntchito Choyamba', toi: 'Panga Mulimo Kusaanguna', sn: 'Gadzira Purojekiti Kutanga', fr: 'Créer un projet d’abord' }],
  ['No research project yet', { bem: 'Tapali umulimo wa kufwailisha', nya: 'Palibe ntchito ya kafukufuku', toi: 'Kunyina mulimo', sn: 'Hapana purojekiti yetsvakurudzo', fr: 'Aucun projet de recherche' }],

  // Payments / Profile / Legal
  ['Verify Payment Status', { bem: 'Moneni Imalilo', nya: 'Onani Malipiro', toi: 'Bona Kubbadala', sn: 'Ongorora Kubhadhara', fr: 'Vérifier le paiement' }],
  ['Official Receipt', { bem: 'Risiti', nya: 'Lisiti', toi: 'Lisiti', sn: 'Risiti', fr: 'Reçu officiel' }],
  ['Download My Data', { bem: 'Kopolola Ifyandi', nya: 'Koperani Zanga', toi: 'Kopolola Zyangu', sn: 'Dhaunirodha Data Yangu', fr: 'Télécharger mes données' }],
  ['Delete Account', { bem: 'Futa Akauti', nya: 'Fufutani Akaunti', toi: 'Gwisya Akaunti', sn: 'Bvisa Akaundi', fr: 'Supprimer le compte' }],
  ['Legal & Policies', { bem: 'Amafunde', nya: 'Malamulo', toi: 'Milawo', sn: 'Mitemo', fr: 'Mentions légales' }],
  ['Support:', { bem: 'Ubwafwilisho:', nya: 'Thandizo:', toi: 'Lugwasyo:', sn: 'Rubatsiro:', fr: 'Support :' }],
  ['Loading Research Workspace…', { bem: 'Cileisuka Ukufwailisha…', nya: 'Kukutsegula Kafukufuku…', toi: 'Cilajula Kuvwuntauzya…', sn: 'Kuri kuvhura Tsvakurudzo…', fr: 'Chargement de l’espace Recherche…' }],
];

type NonEnLocale = Exclude<SupportedLocale, 'en'>;

const PHRASE_MAP: Record<NonEnLocale, Map<string, string>> = {
  bem: new Map(),
  nya: new Map(),
  toi: new Map(),
  sn: new Map(),
  fr: new Map(),
};

for (const [enText, targets] of PHRASE_ENTRIES) {
  const normKey = enText.replace(/\s+/g, ' ').trim();
  if (targets.bem) PHRASE_MAP.bem.set(normKey, targets.bem);
  if (targets.nya) PHRASE_MAP.nya.set(normKey, targets.nya);
  if (targets.toi) PHRASE_MAP.toi.set(normKey, targets.toi);
  if (targets.sn) PHRASE_MAP.sn.set(normKey, targets.sn);
  if (targets.fr) PHRASE_MAP.fr.set(normKey, targets.fr);
}

const WELCOME_PREFIX: Record<NonEnLocale, string> = {
  bem: 'Mwaiseni, ',
  nya: 'Takulandirani, ',
  toi: 'Twamutambula, ',
  sn: 'Mauya zvakare, ',
  fr: 'Bon retour, ',
};

const YEAR_PREFIX: Record<NonEnLocale, string> = {
  bem: 'Umwaka ',
  nya: 'Chaka ',
  toi: 'Mwaka ',
  sn: 'Gore ',
  fr: 'Année ',
};

const DAYS_SUFFIX: Record<NonEnLocale, string> = {
  bem: ' Inshiku',
  nya: ' Masiku',
  toi: ' Mazuba',
  sn: ' Mazuva',
  fr: ' jours',
};

const STATUS_PREFIX: Record<NonEnLocale, string> = {
  bem: 'Imibele: ',
  nya: 'Mkhalidwe: ',
  toi: 'Cimo: ',
  sn: 'Mamiriro: ',
  fr: 'Statut : ',
};

const MAX_MENTEES_PREFIX: Record<NonEnLocale, string> = {
  bem: 'Abasambi abengi: ',
  nya: 'Ophunzira ambiri: ',
  toi: 'Basikwiiya banji: ',
  sn: 'Vadzidzi vakawanda: ',
  fr: 'Mentorés max : ',
};

const CURRENT_VERSION_PREFIX: Record<NonEnLocale, string> = {
  bem: 'Ikopya lya nomba: ',
  nya: 'Mtundu waposachedwa: ',
  toi: 'Cipimo cino: ',
  sn: 'Shanduro yazvino: ',
  fr: 'Version actuelle : ',
};

const WORDS_SUFFIX: Record<NonEnLocale, string> = {
  bem: ' amashiwi',
  nya: ' mawu',
  toi: ' majwi',
  sn: ' mazwi',
  fr: ' mots',
};

const DRAFTS_PREFIX: Record<NonEnLocale, string> = {
  bem: 'Amakopya ya Fiputulwa ',
  nya: 'Zolemba za Magawo ',
  toi: 'Zyakulemba ',
  sn: 'Zvinyorwa zveZvikamu ',
  fr: 'Brouillons de sections ',
};

const IN_YOUR_COURSES_SUFFIX: Record<NonEnLocale, string> = {
  bem: ' mu masambililo yenu',
  nya: ' m’maphunziro anu',
  toi: ' mu zyiisyo zyako',
  sn: ' muzvidzidzo zvako',
  fr: ' dans vos cours et votre programme',
};

const AVAILABLE_UPLOADED_FIRST: Record<NonEnLocale, string> = {
  bem: ' filipo · Amafayelo ayatumwa pa ntanshi',
  nya: ' zilipo · Mafayilo oikidwa patsogolo',
  toi: ' ziliko · Mafayilo atumwa atala',
  sn: ' zviripo · Mafaira akaiswa anotanga',
  fr: ' disponibles · Fichiers importés en premier',
};

const ALL_LABEL: Record<NonEnLocale, string> = {
  bem: 'Fyonse',
  nya: 'Zonse',
  toi: 'Zyoonse',
  sn: 'Zvose',
  fr: 'Tous',
};

const MY_COURSES_LABEL: Record<NonEnLocale, string> = {
  bem: 'Amasambililo Yandi',
  nya: 'Maphunziro Anga',
  toi: 'Zyiisyo Zyangu',
  sn: 'Zvidzidzo Zvangu',
  fr: 'Mes cours',
};

const TRIAL_LABEL: Record<NonEnLocale, string> = {
  bem: 'Icesho ca Nshiku 7',
  nya: 'Kuyesa kwa Masiku 7',
  toi: 'Kusoleka kwa Mazuba 7',
  sn: 'Kuedza kweMazuva 7',
  fr: 'Essai 7 jours',
};

const ACTIVE_UNTIL_PREFIX: Record<NonEnLocale, string> = {
  bem: 'MyScholar ca Mweshi · Cilimo ukufika ',
  nya: 'MyScholar cha Mwezi · Chikugwira mpaka ',
  toi: 'MyScholar ca Mwezi · Cilabezeka kusika ',
  sn: 'MyScholar cheMwedzi · Chinoshanda kusvika ',
  fr: 'MyScholar Mensuel · Actif jusqu’au ',
};

const DAILY_ACTIVITY_LABEL: Record<NonEnLocale, (d: string) => string> = {
  bem: (d) => `Imilimo ya Bushiku (Inshiku ${d})`,
  nya: (d) => `Zochita za Tsiku (Masiku ${d})`,
  toi: (d) => `Milimo ya Buzuba (Mazuba ${d})`,
  sn: (d) => `Mabasa eZuva (Mazuva ${d})`,
  fr: (d) => `Activité quotidienne (${d} jours)`,
};

const NO_ACTIVITY_WINDOW: Record<NonEnLocale, (d: string) => string> = {
  bem: (d) => `Tapali imilimo mu nshiku ${d} ishipitile`,
  nya: (d) => `Palibe zochita m’masiku ${d} apita`,
  toi: (d) => `Kunyina milimo mu mazuba ${d} aakainda`,
  sn: (d) => `Hapana mabasa mumazuva ${d} apfuura`,
  fr: (d) => `Aucune activité au cours des ${d} derniers jours`,
};

const PUBLISHED_COURSES: Record<NonEnLocale, (n: string) => string> = {
  bem: (n) => `Amasambililo ${n} yalipo`,
  nya: (n) => `Maphunziro ${n} alipo`,
  toi: (n) => `Zyiisyo ${n} ziliko`,
  sn: (n) => `Zvidzidzo ${n} zviripo`,
  fr: (n) => `${n} cours publiés disponibles`,
};

const YOUR_UPLOADS_SUMMARY: Record<NonEnLocale, (u: string, a: string, e: string) => string> = {
  bem: (u, a, e) => `${u} ifyo mwatumile (${a} fyasuminishiwa) · ${e} amashindano`,
  nya: (u, a, e) => `${u} zomwe munaika (${a} zovomerezedwa) · ${e} mayeso`,
  toi: (u, a, e) => `${u} nzyowakatuma (${a} zyazuminwa) · ${e} mabuzyo`,
  sn: (u, a, e) => `${u} zvawakaisa (${a} zvakatenderwa) · ${e} bvunzo`,
  fr: (u, a, e) => `${u} vos imports (${a} approuvés) · ${e} examens à venir`,
};

const ATTEMPTS_SUMMARY: Record<NonEnLocale, (t: string, q: string, e: string) => string> = {
  bem: (t, q, e) => `Imishapo ${t} (${q} quizlets · ${e} amashindano)`,
  nya: (t, q, e) => `Kuyesa ${t} (${q} quizlets · ${e} mayeso)`,
  toi: (t, q, e) => `Kusoleka ${t} (${q} quizlets · ${e} mabuzyo)`,
  sn: (t, q, e) => `Kuedza ${t} (${q} quizlets · ${e} bvunzo)`,
  fr: (t, q, e) => `${t} tentatives (${q} quizlets · ${e} examens)`,
};

export function translateUiText(locale: SupportedLocale, rawText: string): string {
  if (locale === 'en' || !rawText) return rawText;

  const matchWs = rawText.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!matchWs) return rawText;
  const [, leading, core, trailing] = matchWs;
  if (!core) return rawText;

  const normalizedCore = core.replace(/\s+/g, ' ').trim();
  const exact = PHRASE_MAP[locale].get(normalizedCore);
  if (exact) return `${leading}${exact}${trailing}`;

  if (normalizedCore.startsWith('Welcome back, ')) {
    return `${leading}${WELCOME_PREFIX[locale]}${normalizedCore.slice('Welcome back, '.length)}${trailing}`;
  }
  const yearMatch = normalizedCore.match(/^Year\s+(\d+)$/);
  if (yearMatch) {
    return `${leading}${YEAR_PREFIX[locale]}${yearMatch[1]}${trailing}`;
  }
  const daysBtnMatch = normalizedCore.match(/^(\d+)\s+Days$/);
  if (daysBtnMatch) {
    return `${leading}${daysBtnMatch[1]}${DAYS_SUFFIX[locale]}${trailing}`;
  }
  const inCoursesMatch = normalizedCore.match(/^(\d+)\s+in your courses & program$/);
  if (inCoursesMatch) {
    return `${leading}${inCoursesMatch[1]}${IN_YOUR_COURSES_SUFFIX[locale]}${trailing}`;
  }
  const availMatch = normalizedCore.match(/^(\d+)\s+available · Uploaded files shown first$/);
  if (availMatch) {
    return `${leading}${availMatch[1]}${AVAILABLE_UPLOADED_FIRST[locale]}${trailing}`;
  }
  const allMatch = normalizedCore.match(/^All\s*(\(\d+\))$/);
  if (allMatch) {
    return `${leading}${ALL_LABEL[locale]} ${allMatch[1]}${trailing}`;
  }
  const myCoursesMatch = normalizedCore.match(/^My Courses\s*(\(\d+\))$/);
  if (myCoursesMatch) {
    return `${leading}${MY_COURSES_LABEL[locale]} ${myCoursesMatch[1]}${trailing}`;
  }
  const pubCoursesMatch = normalizedCore.match(/^(\d+)\s+published courses? available$/);
  if (pubCoursesMatch) {
    return `${leading}${PUBLISHED_COURSES[locale](pubCoursesMatch[1])}${trailing}`;
  }
  const attemptsMatch = normalizedCore.match(/^(\d+)\s+attempts\s*\((\d+)\s+quizlets\s*·\s*(\d+)\s+exams\)$/);
  if (attemptsMatch) {
    return `${leading}${ATTEMPTS_SUMMARY[locale](attemptsMatch[1], attemptsMatch[2], attemptsMatch[3])}${trailing}`;
  }
  const uploadsMatch = normalizedCore.match(/^(\d+)\s+your uploads\s*\((\d+)\s+approved\)\s*·\s*(\d+)\s+exams ahead$/);
  if (uploadsMatch) {
    return `${leading}${YOUR_UPLOADS_SUMMARY[locale](uploadsMatch[1], uploadsMatch[2], uploadsMatch[3])}${trailing}`;
  }
  const dailyMatch = normalizedCore.match(/^Daily Recorded Activity\s*\((\d+)-Day Window\)$/);
  if (dailyMatch) {
    return `${leading}${DAILY_ACTIVITY_LABEL[locale](dailyMatch[1])}${trailing}`;
  }
  const noActMatch = normalizedCore.match(/^No recorded activity in the past\s+(\d+)\s+days$/);
  if (noActMatch) {
    return `${leading}${NO_ACTIVITY_WINDOW[locale](noActMatch[1])}${trailing}`;
  }
  const monthlyUntilMatch = normalizedCore.match(/^MyScholar Monthly\s*·\s*Active until\s+(.+)$/);
  if (monthlyUntilMatch) {
    return `${leading}${ACTIVE_UNTIL_PREFIX[locale]}${monthlyUntilMatch[1]}${trailing}`;
  }
  const trialDetailMatch = normalizedCore.match(/^7-Day Free Trial\s*\((.+)\)$/);
  if (trialDetailMatch) {
    return `${leading}${TRIAL_LABEL[locale]} (${trialDetailMatch[1]})${trailing}`;
  }
  const trialBadgeMatch = normalizedCore.match(/^7-Day Trial:\s*(.+)$/);
  if (trialBadgeMatch) {
    return `${leading}${TRIAL_LABEL[locale]}: ${trialBadgeMatch[1]}${trailing}`;
  }
  if (normalizedCore.startsWith('Status: ')) {
    return `${leading}${STATUS_PREFIX[locale]}${normalizedCore.slice('Status: '.length)}${trailing}`;
  }
  if (normalizedCore.startsWith('Max mentees: ')) {
    return `${leading}${MAX_MENTEES_PREFIX[locale]}${normalizedCore.slice('Max mentees: '.length)}${trailing}`;
  }
  if (normalizedCore.startsWith('Current version: ')) {
    return `${leading}${CURRENT_VERSION_PREFIX[locale]}${normalizedCore.slice('Current version: '.length)}${trailing}`;
  }
  const wordsMatch = normalizedCore.match(/^(\d+)\s+words$/);
  if (wordsMatch) {
    return `${leading}${wordsMatch[1]}${WORDS_SUFFIX[locale]}${trailing}`;
  }
  const draftCountMatch = normalizedCore.match(/^Section Drafts\s*(\(\d+\))$/);
  if (draftCountMatch) {
    return `${leading}${DRAFTS_PREFIX[locale]}${draftCountMatch[1]}${trailing}`;
  }
  if (normalizedCore.startsWith('Methodology Designer — ')) {
    return `${leading}${translate(locale, 'research.tab.methodology')} — ${normalizedCore.slice('Methodology Designer — '.length)}${trailing}`;
  }
  if (normalizedCore.startsWith('Free Trial · ')) {
    const rest = normalizedCore.slice('Free Trial · '.length);
    return `${leading}${TRIAL_LABEL[locale]} · ${rest}${trailing}`;
  }
  if (normalizedCore.startsWith('Subscribed · ')) {
    return `${leading}${translate(locale, 'header.subscribed')} · ${normalizedCore.slice('Subscribed · '.length)}${trailing}`;
  }
  if (normalizedCore.startsWith('Expired · ')) {
    return `${leading}${translate(locale, 'header.expired')} · ${normalizedCore.slice('Expired · '.length)}${trailing}`;
  }

  return rawText;
}

export function readStoredLocale(): SupportedLocale {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (saved) return normalizeLocale(saved);
    }
  } catch {
    // Ignore storage errors
  }
  return 'en';
}

export function persistStoredLocale(locale: SupportedLocale): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    }
  } catch {
    // Ignore storage errors
  }
}

export function applyDocumentLocale(locale: SupportedLocale): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = locale;
  }
}
