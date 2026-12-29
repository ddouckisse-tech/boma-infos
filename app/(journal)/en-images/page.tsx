import { LatestStories } from "@/components/custom/latest-stories";
export const revalidate = 60;
export const metadata = {
  title: "Le Gabon en images",
  alternates: { canonical: "/en-images" },
};
export default function Page() {
  return <LatestStories photos />;
}
