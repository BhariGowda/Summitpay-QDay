import { redirect } from "next/navigation";

/** The app opens on the campaigns list. The kit's setup checklist lives at /setup. */
export default function Home() {
  redirect("/campaigns");
}
