# Verified purchase reviews

Buyers can write one product review per purchased order line and one seller-service review per shop order after payment, delivery and explicit buyer receipt confirmation. Ratings are integers 1–5 with 10–2000 characters of feedback. Repeat identical submissions return the original record; changed duplicate submissions are rejected. Review text is immutable after submission.

Only orders with `paymentEnvironment=LIVE` contribute public reviews and ratings. `SIMULATION` reviews are available privately on the buyer/seller order view for testing and never affect public averages, search markup or public review lists. Existing unknown reviews default to `isTest=true`; no legacy rating is promoted to verified without a confirmed payment history. There is no live-payment activation in this feature.

Public reviewers display a first name, date, star rating, feedback and seller response. Email, order IDs, addresses and full buyer names are omitted. Seller reviews summarize service; product reviews summarize the purchased listing. Public lists are paginated and fetched only when expanded in the UI. Seller identity already displays seller rating/count, or “No reviews yet.”

Sellers respond through their order's Purchase reviews panel. Replies require ownership and the current record version. Hidden reviews cannot receive replies. Buyers receive a notification when the seller responds; sellers receive notification of new reviews. Private/test notifications link only to authorized order views.

Signed-in users can report reviews or responses; they cannot report their own review. Duplicate reports from the same account reuse the report. Admin → Purchase reviews opens the reported-content queue and also lists product and seller reviews. Independent admins can hide/restore reviews and remove seller responses with a recorded reason. Hiding a review or removing a response upholds open reports. Publishing without removal dismisses them. Hidden reviews are excluded from aggregates. Legitimate criticism is not grounds for removal. Administrative changes and replies are audited. No reviewer can moderate their own purchase or shop through an admin role.

Review writes serialize on the order, shop order, seller profile and (for product ratings) product. Recalculation counts only visible, non-test, confirmed LIVE purchases. Public endpoints independently enforce eligibility, including for legacy records. Review reports use a validated polymorphic review type/id; application-level cleanup must delete reports before permanently deleting reviews.

Migration `20261116T1601_verified_purchase_reviews` adds review metadata and reports without deleting existing records. `node --test --test-isolation=none tests/reviews-api.test.js` checks eligibility, ownership, idempotency, public privacy, test isolation, seller responses, reports, independent moderation and aggregate updates using disposable fixtures.
