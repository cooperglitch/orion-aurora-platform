import { Cloud, Database, MapPin, Satellite } from 'lucide-react';
import { Link } from 'react-router-dom';
import ScrollReveal from '../components/ScrollReveal';
import SiteFooter from '../components/SiteFooter';

const sources = [
  {
    icon: Satellite,
    title: 'Solar Wind Satellites',
    description: 'Minute-by-minute readings from the L1 satellite NOAA currently marks as active',
  },
  {
    icon: Database,
    title: 'NOAA SWPC',
    description: 'Kp index and forecast, storm alerts, and the OVATION aurora model',
  },
  {
    icon: Cloud,
    title: 'Cloud Cover',
    description: 'Current cloud from Open-Meteo, with MET Norway as a backup',
  },
  {
    icon: MapPin,
    title: 'Sky Darkness',
    description: 'Estimated from place type (OpenStreetMap), sun position and moon phase',
  },
];

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <main>
        <section className="starfield relative overflow-hidden px-4 py-20 sm:px-6">
          <div className="relative z-10 mx-auto max-w-6xl">
            <Link to="/" className="inline-flex items-center text-sm text-muted transition hover:text-primary">
              ← Back to Home
            </Link>

            <ScrollReveal className="mt-12 max-w-3xl">
              <p className="mb-4 text-xs uppercase tracking-[0.28em] text-primary">ABOUT</p>
              <h1 className="text-gradient-aurora font-heading text-5xl font-bold tracking-tight sm:text-6xl">SWAAF</h1>
              <p className="mt-6 text-base leading-relaxed text-muted sm:text-lg">
                SWAAF is a space weather intelligence platform focused on one mission: helping people understand,
                predict, and experience aurora events with scientific confidence.
              </p>
            </ScrollReveal>
          </div>
        </section>

        <section className="bg-gradient-aurora px-4 py-20 sm:px-6">
          <ScrollReveal className="mx-auto max-w-3xl">
            <h2 className="font-heading text-3xl font-bold sm:text-4xl">Our Mission</h2>
            <p className="mt-5 text-base leading-relaxed text-muted sm:text-lg">
              We believe aurora forecasting should be accessible to everyone, from first-time stargazers to
              astrophotographers planning expedition-level shoots.
            </p>
            <p className="mt-4 text-base leading-relaxed text-muted sm:text-lg">
              By combining live satellite data with NOAA's aurora model and local cloud cover, SWAAF turns complex heliophysics into clear,
              actionable decisions: when to go and where to look.
            </p>
          </ScrollReveal>
        </section>

        <section className="px-4 py-20 sm:px-6">
          <div className="mx-auto max-w-6xl">
            <ScrollReveal>
              <h2 className="font-heading text-3xl font-bold sm:text-4xl">Data Sources</h2>
            </ScrollReveal>

            <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
              {sources.map((item, index) => {
                const Icon = item.icon;
                return (
                  <ScrollReveal key={item.title} delay={index * 0.1} className="bg-aurora-card rounded-xl p-6">
                    <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <Icon size={22} />
                    </div>
                    <h3 className="font-heading text-xl font-semibold">{item.title}</h3>
                    <p className="mt-3 text-sm leading-relaxed text-muted">{item.description}</p>
                  </ScrollReveal>
                );
              })}
            </div>
          </div>
        </section>

        <section className="bg-gradient-aurora px-4 py-20 sm:px-6">
          <ScrollReveal className="mx-auto max-w-4xl">
            <h2 className="font-heading text-3xl font-bold sm:text-4xl">Our Technology</h2>
            <p className="mt-5 text-base leading-relaxed text-muted sm:text-lg">
              SWAAF reads solar wind data every minute, and refreshes NOAA's 65,000-point aurora probability grid
              every 30 minutes.
            </p>
            <p className="mt-4 text-base leading-relaxed text-muted sm:text-lg">
              Each location gets a 0-100 visibility score that combines aurora probability (40%), clear sky (35%) and
              darkness (25%).
            </p>
            <p className="mt-4 text-base leading-relaxed text-muted sm:text-lg">
              A rule-based monitor watches the magnetic field (Bz) and solar wind speed for signs of a substorm, and
              saved locations trigger an alert when their score crosses your threshold.
            </p>
          </ScrollReveal>
        </section>

        <section className="px-4 py-20 text-center sm:px-6">
          <ScrollReveal className="mx-auto max-w-3xl">
            <h2 className="font-heading text-3xl font-bold sm:text-4xl">Ready to Chase the Light?</h2>
            <Link
              to="/map"
              className="glow-green mt-8 inline-flex rounded-full bg-primary px-10 py-3 font-medium text-black transition hover:brightness-110"
            >
              Open Live Map
            </Link>
          </ScrollReveal>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
