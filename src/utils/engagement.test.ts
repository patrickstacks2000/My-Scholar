import test from 'node:test';
import assert from 'node:assert/strict';
import { generate7DayEngagementData } from './engagement';
import type { Profile, Resource } from './academic';

const MOCK_PROFILE: Profile = {
  id: 'usr-1',
  username: 'mwamba',
  role: 'student',
  onboarding_completed: true,
  full_name: 'Mwamba Chanda',
  correspondence_email: 'mwamba@unza.zm',
  phone_number: '+260977123456',
  institution_id: 'inst-unza',
  program_id: 'prog-econ',
  year_of_study: 2,
  subscription_tier: 'tier_2',
  qualifications: null,
};

test('generate7DayEngagementData returns exactly 7 daily points with valid metrics', () => {
  const resources: Resource[] = [
    {
      id: 'res-1',
      title: 'Macroeconomics Past Paper',
      hub_type: 'file',
      category: 'past_paper',
      course_code: 'EC201',
      academic_year: 2025,
      media_url: 'https://example.com/file.pdf',
      thumbnail_url: null,
      duration_seconds: null,
      extracted_text: null,
      program_id: 'prog-econ',
      institution_id: 'inst-unza',
      created_at: '2026-11-20T10:00:00Z',
    },
  ];

  const data = generate7DayEngagementData(resources, MOCK_PROFILE, Date.parse('2026-11-24T12:00:00Z'));
  assert.equal(data.length, 7);
  assert.ok(data[0].dayLabel);
  assert.ok(typeof data[0].downloads === 'number');
  assert.ok(typeof data[0].videoMinutes === 'number');
  assert.ok(data[6].downloads >= 0);
  assert.ok(data[6].videoMinutes >= 0);
});
