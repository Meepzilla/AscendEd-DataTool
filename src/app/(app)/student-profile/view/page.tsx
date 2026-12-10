'use client';

import { Suspense } from 'react';
import StudentProfileView from './StudentProfileView';

// The student is handed over on the device (src/lib/student-nav.ts) rather than in a dynamic route segment,
// so the page can be exported statically for the Android build and no student id appears in the address.
export default function StudentProfilePage() {
  return (
    <Suspense fallback={null}>
      <StudentProfileView />
    </Suspense>
  );
}
