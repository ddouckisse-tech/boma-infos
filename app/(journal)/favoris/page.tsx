import { SavedStories } from "@/components/custom/saved-stories";
import { LocalizedText } from "@/components/custom/localized-text";
import { PageHeader } from "@/components/custom/page-header";
import { Container } from "@/components/custom/container";
export const metadata = { title: "Mes favoris", robots: { index: false } };
export default function Favorites() {
  return (
    <>
      <PageHeader
        width="reading"
        title={<LocalizedText fr="Mes favoris" en="Bookmarks" />}
        description={
          <LocalizedText
            fr="Articles enregistrés sur cet appareil."
            en="Articles saved on this device."
          />
        }
      />
      <Container width="reading" className="py-8">
        <SavedStories />
      </Container>
    </>
  );
}
