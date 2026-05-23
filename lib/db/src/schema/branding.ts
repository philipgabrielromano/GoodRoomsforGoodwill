import { pgTable, serial, text } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const brandingTable = pgTable("branding", {
  id: serial("id").primaryKey(),
  appName: text("app_name").notNull().default("Room Booking"),
  primaryColor: text("primary_color").notNull().default("221 83% 53%"),
  accentColor1: text("accent_color_1").notNull().default("142 71% 45%"),
  accentColor2: text("accent_color_2").notNull().default("38 92% 50%"),
  backgroundColor: text("background_color").notNull().default("40 20% 97%"),
  logoUrl: text("logo_url"),
  emailFooter: text("email_footer"),
});

export const insertBrandingSchema = createInsertSchema(brandingTable).omit({ id: true });
export type InsertBranding = z.infer<typeof insertBrandingSchema>;
export type BrandingRow = typeof brandingTable.$inferSelect;
