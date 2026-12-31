import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLocale,
  SUPPORTED_LOCALES,
  translate,
  translateUiText,
} from './i18n';

test('normalizeLocale maps aliases and defaults unknown locales to en', () => {
  assert.equal(normalizeLocale('en'), 'en');
  assert.equal(normalizeLocale('fr-FR'), 'fr');
  assert.equal(normalizeLocale('bemba'), 'bem');
  assert.equal(normalizeLocale('chinyanja'), 'nya');
  assert.equal(normalizeLocale('ny'), 'nya');
  assert.equal(normalizeLocale('chitonga'), 'toi');
  assert.equal(normalizeLocale('sn'), 'sn');
  assert.equal(normalizeLocale('ChiShona'), 'sn');
  assert.equal(normalizeLocale('shona'), 'sn');
  assert.equal(normalizeLocale('xx-unknown'), 'en');
  assert.equal(normalizeLocale(null), 'en');
});

test('translate returns localized labels across all supported locales', () => {
  assert.equal(translate('en', 'nav.research'), 'Research');
  assert.equal(translate('fr', 'nav.research'), 'Recherche');
  assert.equal(translate('bem', 'nav.research'), 'Ukufwailisha');
  assert.equal(translate('nya', 'nav.research'), 'Kafukufuku');
  assert.equal(translate('toi', 'nav.research'), 'Kuvwuntauzya');
  assert.equal(translate('sn', 'nav.research'), 'Tsvakurudzo');
  assert.equal(translate('bem', 'header.browse_files'), 'Mona Amafayelo');
  assert.equal(translate('bem', 'header.subscribed'), 'Mwalilipila');
  assert.equal(translate('sn', 'header.subscribed'), 'Wakabhadhara');
  assert.equal(translate('fr', 'header.subscribed'), 'Abonné');
});

test('translateUiText translates whole-app phrases, Dashboard cards, and dynamic prefixes safely', () => {
  assert.equal(translateUiText('fr', 'Dashboard'), 'Tableau de bord');
  assert.equal(translateUiText('bem', 'Welcome back, Patrick'), 'Mwaiseni, Patrick');
  assert.equal(translateUiText('sn', 'Welcome back, Patrick'), 'Mauya zvakare, Patrick');
  assert.equal(translateUiText('nya', 'Year 3'), 'Chaka 3');
  assert.equal(translateUiText('toi', 'Save Changes'), 'Bamba Zyasanduka');
  assert.equal(translateUiText('fr', '142 words'), '142 mots');
  assert.equal(
    translateUiText('sn', 'File Hub Materials'),
    'Zvekudzidza muMafaira'
  );
  assert.equal(
    translateUiText('fr', 'Recorded lectures, worked tutorials, and lab walkthroughs.'),
    'Cours enregistrés, travaux dirigés et démos pratiques.'
  );
  assert.equal(
    translateUiText('sn', 'Admin · Unlimited Access'),
    'Admin · Kupinda Kusina Muganhu'
  );
  assert.equal(
    translateUiText('fr', 'Live metrics computed from your saved practice exams,\n  short course enrollments, weekly study plan, and hub resources.'),
    'Indicateurs en direct calculés à partir de vos examens blancs, cours courts, planning hebdomadaire et ressources.'
  );
  assert.equal(
    translateUiText('sn', '3 in your courses & program'),
    '3 muzvidzidzo zvako'
  );
  assert.equal(translateUiText('en', 'Dashboard'), 'Dashboard');
  assert.equal(translateUiText('fr', 'Custom User Title'), 'Custom User Title');
  assert.equal(translateUiText('fr', '  Refresh  '), '  Actualiser  ');
});

test('SUPPORTED_LOCALES exposes EN, Bemba, Nyanja, Tonga, Shona, and French', () => {
  assert.deepEqual(
    SUPPORTED_LOCALES.map((l) => l.code),
    ['en', 'bem', 'nya', 'toi', 'sn', 'fr']
  );
});
