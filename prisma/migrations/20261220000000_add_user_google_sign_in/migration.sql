-- Google sign-in: accounts created with Google have no password.
ALTER TABLE "User" ALTER COLUMN "passwordHash" DROP NOT NULL;

-- Google account subject ("sub") for sign-in and linking.
ALTER TABLE "User" ADD COLUMN "googleId" TEXT;

CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");
