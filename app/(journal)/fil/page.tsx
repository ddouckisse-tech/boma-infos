import { LatestStories } from "@/components/custom/latest-stories";
export const revalidate = 60;
export const metadata = {
  title: "En continu",
  alternates: { canonical: "/fil" },
};
export default function Page() {
  return <LatestStories />;
}
