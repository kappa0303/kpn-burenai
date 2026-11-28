import { test } from 'node:test';
import { firestoreStore } from '../apps/api/src/core/store';
import { captionCapacity } from './caption-capacity';

for (const size of [3, 4]) {
  test(`Phase 4A Firestore Emulator capacity, ${size} speakers`, { timeout: 600_000 },
    context => captionCapacity(firestoreStore(), 'firestore-emulator', size, context));
}
