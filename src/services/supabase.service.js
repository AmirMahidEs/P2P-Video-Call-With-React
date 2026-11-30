import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabasePublishableKey) {
  throw new Error("SUPABASE_CONFIG_MISSING");
}

export const supabase = createClient(supabaseUrl, supabasePublishableKey);

export const createRealtimeChannel = (topic) => {
  return supabase.channel(topic, {
    config: {
      private: false,
      broadcast: {
        self: false,
      },
    },
  });
};
