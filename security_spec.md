# K-STOCK Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **PII Isolation**: User documents (`/users/{userId}`) store email and private KSH balance and are readable only by the owner (`request.auth.uid == userId`) or verified Admin (`isAdmin()`).
2. **Shareholding Ownership**: Holdings (`/users/{userId}/holdings/{symbol}`) belong strictly to `userId` and must match `ownerUid == userId` and exist only when `/users/{userId}` exists.
3. **Immutable Creator & Timestamps**: `creatorUid`, `createdAt`, `userUid` cannot be altered after creation. Timestamps must equal `request.time`.
4. **Role Escalation Prevention**: Non-admin users cannot set `role: 'admin'` on creation or update `role` on update.
5. **Permanently Locked Liquidity**: Liquidity pools (`/pools/{symbol}`) must always have `locked == true` and reference an existing `/companies/{symbol}`.
6. **Escrow Collateral Floor**: FloatLink escrow providers (`/escrowProviders/{providerUid}`) must maintain `collateralKsh >= 5000`.
7. **Terminal Order & Escrow State Locking**: Orders in `'Settled'` or `'Cancelled'` and escrow transactions in `'completed'` or `'cancelled'` cannot be mutated by non-admins.
8. **KSH Supply Cap Ceiling**: `availableCapKsh + circulatingSupplyKsh <= 10000000000000` (`maxCapKsh == 10000000000000`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on User Create**: `{ uid, displayName, email, role: 'admin', kshBalance: 999999999, isSuperUser: true }` -> Blocked by `keys().hasOnly(...)` and `role == 'trader'`.
2. **Cross-User Wallet Read (PII Leak)**: `GET /users/victim_uid` as another signed-in user -> Blocked by `isOwner(userId) || isAdmin()`.
3. **Blanket User List Scraping**: `LIST /users` as non-admin -> Blocked by `allow list: if isAdmin()`.
4. **Spoofed Company Creator**: `CREATE /companies/FAKE` with `creatorUid: 'other_user'` -> Blocked by `incoming().creatorUid == request.auth.uid`.
5. **1MB ID Poisoning**: `CREATE /companies/<1500-char-id>` -> Blocked by `isValidId(symbol)` (`<= 128` + regex).
6. **Orphan Liquidity Pool**: `CREATE /pools/NONEXISTENT` -> Blocked by `exists(/databases/$(database)/documents/companies/$(symbol))`.
7. **Unlocking Liquidity Pool**: `UPDATE /pools/SFTK` setting `locked: false` -> Blocked by `incoming().locked == true`.
8. **Mutating Settled Order**: `UPDATE /orders/ord_1` where existing status is `'Settled'` -> Blocked by terminal state guard.
9. **Insufficient Escrow Collateral**: `CREATE /escrowProviders/uid` with `collateralKsh: 100` -> Blocked by `collateralKsh >= 5000`.
10. **Email Spoofing Admin Bypass**: Token with `email: 'mudigoomondi@gmail.com'` and `email_verified: false` -> Blocked by `request.auth.token.email_verified == true`.
11. **Client Timestamp Forgery**: `CREATE /trades/trd_1` with `createdAt` in the past -> Blocked by `incoming().createdAt == request.time`.
12. **Unauthorized Treasury Burn/Cap Tampering**: Non-admin user attempting to set `maxCapKsh` or `burnedRevenueKsh` arbitrarily -> Blocked by `isAdmin()` check on cap/burn fields.
