DROP INDEX IF EXISTS "FriendRequest_recipientId_status_createdAt_idx";
DROP INDEX IF EXISTS "FriendRequest_senderId_status_createdAt_idx";
CREATE INDEX "FriendRequest_recipientId_status_createdAt_id_idx"
  ON "FriendRequest"("recipientId", "status", "createdAt", "id");
CREATE INDEX "FriendRequest_senderId_status_createdAt_id_idx"
  ON "FriendRequest"("senderId", "status", "createdAt", "id");

CREATE INDEX "Friendship_userId_createdAt_id_idx"
  ON "Friendship"("userId", "createdAt", "id");
CREATE INDEX "FriendBlock_blockerId_createdAt_id_idx"
  ON "FriendBlock"("blockerId", "createdAt", "id");

DROP INDEX IF EXISTS "Notification_userId_readAt_createdAt_idx";
DROP INDEX IF EXISTS "Notification_guestIdentityId_readAt_createdAt_idx";
CREATE INDEX "Notification_userId_readAt_createdAt_id_idx"
  ON "Notification"("userId", "readAt", "createdAt", "id");
CREATE INDEX "Notification_guestIdentityId_readAt_createdAt_id_idx"
  ON "Notification"("guestIdentityId", "readAt", "createdAt", "id");
CREATE INDEX "Notification_userId_createdAt_id_idx"
  ON "Notification"("userId", "createdAt", "id");
CREATE INDEX "Notification_guestIdentityId_createdAt_id_idx"
  ON "Notification"("guestIdentityId", "createdAt", "id");
