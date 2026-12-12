import SeedPage from '@/components/SeedPage';

// Página para la dueña (no enlazada desde la app): siembra la caché con las ~200 palabras en el estilo nuevo.
export const metadata = { title: 'Sembrar dibujos · Your Story', robots: { index: false, follow: false } };

export default function Semilla() {
  return <SeedPage />;
}
