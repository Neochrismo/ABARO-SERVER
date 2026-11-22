// Load the development database settings, then isolate automated file uploads
// from the real Supabase and R2 buckets configured for the running application.
import "dotenv/config";

process.env.STORAGE_DRIVER = "local";
// Tests may queue synthetic emails; only explicitly injected test senders run.
process.env.EMAIL_DELIVERY_ENABLED = "false";
process.env.ABAROVIA_TEST_MODE = "true";
