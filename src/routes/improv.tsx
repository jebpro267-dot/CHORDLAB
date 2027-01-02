import { createFileRoute } from "@tanstack/react-router";
import { ImprovisationStudio } from "@/components/improvisation/ImprovisationStudio";

export const Route = createFileRoute("/improv")({
  head: () => ({
    meta: [
      { title: "Improvisation Studio — ChordLab" },
      {
        name: "description",
        content:
          "Scales, arpeggios, guide tones, verified Hindustani & Carnatic ragas, synced fretboard & piano, lick library, backing tracks, and solo pitch/timing feedback.",
      },
    ],
  }),
  component: ImprovPage,
});

function ImprovPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-10 space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Improvisation Studio</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Practice scales, arpeggios, guide-tone resolutions, Hindustani &amp; Carnatic ragas,
          transposable licks, tala/drone backing tracks, and recorded solo feedback.
        </p>
      </header>
      <ImprovisationStudio />
    </div>
  );
}
