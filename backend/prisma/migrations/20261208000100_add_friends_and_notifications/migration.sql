CREATE TYPE "FriendRequestStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELED');

CREATE TABLE "FriendRequest" (
  "id" UUID NOT NULL,
  "senderId" UUID NOT NULL,
  "recipientId" UUID NOT NULL,
  "status" "FriendRequestStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "respondedAt" TIMESTAMPTZ(3),
  CONSTRAINT "FriendRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FriendRequest_not_self_check" CHECK ("senderId" <> "recipientId")
);
CREATE UNIQUE INDEX "FriendRequest_senderId_recipientId_key" ON "FriendRequest"("senderId", "recipientId");
CREATE INDEX "FriendRequest_recipientId_status_createdAt_idx" ON "FriendRequest"("recipientId", "status", "createdAt");
CREATE INDEX "FriendRequest_senderId_status_createdAt_idx" ON "FriendRequest"("senderId", "status", "createdAt");

CREATE TABLE "Friendship" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "friendUserId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Friendship_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Friendship_not_self_check" CHECK ("userId" <> "friendUserId")
);
CREATE UNIQUE INDEX "Friendship_userId_friendUserId_key" ON "Friendship"("userId", "friendUserId");
CREATE INDEX "Friendship_friendUserId_idx" ON "Friendship"("friendUserId");

CREATE TABLE "FriendBlock" (
  "id" UUID NOT NULL,
  "blockerId" UUID NOT NULL,
  "blockedId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FriendBlock_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FriendBlock_not_self_check" CHECK ("blockerId" <> "blockedId")
);
CREATE UNIQUE INDEX "FriendBlock_blockerId_blockedId_key" ON "FriendBlock"("blockerId", "blockedId");
CREATE INDEX "FriendBlock_blockedId_idx" ON "FriendBlock"("blockedId");

CREATE TABLE "Notification" (
  "id" UUID NOT NULL,
  "userId" UUID,
  "guestIdentityId" UUID,
  "category" VARCHAR(24) NOT NULL,
  "type" VARCHAR(64) NOT NULL,
  "titleKey" VARCHAR(96) NOT NULL,
  "bodyKey" VARCHAR(96) NOT NULL,
  "payload" JSONB,
  "dedupeKey" VARCHAR(180),
  "readAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Notification_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Notification_exactly_one_owner_check"
    CHECK (("userId" IS NOT NULL AND "guestIdentityId" IS NULL)
        OR ("userId" IS NULL AND "guestIdentityId" IS NOT NULL))
);
CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");
CREATE INDEX "Notification_userId_readAt_createdAt_idx" ON "Notification"("userId", "readAt", "createdAt");
CREATE INDEX "Notification_guestIdentityId_readAt_createdAt_idx" ON "Notification"("guestIdentityId", "readAt", "createdAt");

ALTER TABLE "FriendRequest" ADD CONSTRAINT "FriendRequest_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FriendRequest" ADD CONSTRAINT "FriendRequest_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_friendUserId_fkey" FOREIGN KEY ("friendUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FriendBlock" ADD CONSTRAINT "FriendBlock_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FriendBlock" ADD CONSTRAINT "FriendBlock_blockedId_fkey" FOREIGN KEY ("blockedId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_guestIdentityId_fkey" FOREIGN KEY ("guestIdentityId") REFERENCES "GuestIdentity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
