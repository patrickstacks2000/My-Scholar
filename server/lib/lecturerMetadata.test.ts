import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  compactLecturerMetaForJwt,
  isAuthMetadataOversized,
  parseImageDataUri,
} from './lecturerMetadata.ts';

describe('lecturerMetadata', () => {
  it('strips inline base64 images and bulky bio text so JWT metadata stays under 1.6 KB', () => {
    const hugeBase64 = 'data:image/png;base64,' + 'A'.repeat(25_000);
    const oversizedMeta = {
      lecturer_verification: {
        is_verified_lecturer: true,
        lecturer_status: 'approved',
        verification_status: 'approved',
        onboarding_completed: true,
        avatar_url: hugeBase64,
        bio: 'B'.repeat(2800),
        teaching_experience_summary: 'E'.repeat(1000),
        department: 'School of Business',
        program_name: 'Accounting & Finance',
        courses_taught: ['ECF 101', 'ACC 201'],
      },
    };

    assert.equal(isAuthMetadataOversized(oversizedMeta), true);

    const compacted = compactLecturerMetaForJwt(oversizedMeta.lecturer_verification);
    assert.equal(compacted.is_verified_lecturer, true);
    assert.equal(compacted.lecturer_status, 'approved');
    assert.equal(compacted.avatar_url, undefined);
    assert.equal((compacted as Record<string, unknown>).bio, undefined);
    assert.ok(JSON.stringify(compacted).length <= 1500);
    assert.equal(
      isAuthMetadataOversized({ lecturer_verification: compacted }),
      false
    );
  });

  it('preserves short https avatar URLs and parses valid base64 image URIs', () => {
    const compact = compactLecturerMetaForJwt({
      is_verified_lecturer: true,
      lecturer_status: 'approved',
      avatar_url: 'https://vppnkktmckbnjehzpnbq.supabase.co/storage/v1/object/public/lecturer-credentials/u1/avatar.jpg',
    });
    assert.ok(String(compact.avatar_url).startsWith('https://'));

    const parsed = parseImageDataUri('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
    assert.ok(parsed);
    assert.equal(parsed.ext, 'jpg');
    assert.equal(parsed.mime, 'image/jpeg');
    assert.equal(parseImageDataUri('https://example.com/photo.jpg'), null);
  });
});
