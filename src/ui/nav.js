// Hash routing: #/ (the plan), #/checkin, #/emergency, #/settings
import { useEffect, useState } from 'preact/hooks';

export function navigate(route) {
  location.hash = `#/${route}`;
  window.scrollTo({ top: 0 });
}

export function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '').split('/');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onHash = () => setRoute(read());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return route;
}
