-- Who the trip searches stays for; used to build booking-site price checks.
ALTER TABLE trips ADD COLUMN guest_adults INTEGER NOT NULL DEFAULT 2 CHECK (guest_adults BETWEEN 1 AND 30);
ALTER TABLE trips ADD COLUMN guest_rooms INTEGER NOT NULL DEFAULT 1 CHECK (guest_rooms BETWEEN 1 AND 10);
