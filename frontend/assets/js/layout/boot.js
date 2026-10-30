// Renders the shared header + footer with zero external dependencies, so
// the nav and Sign Up / Log In buttons appear even if the Supabase CDN is
// down. header-auth.js then swaps the buttons for "Hi, name" when signed in.
import { renderLayout } from './layout.js';

renderLayout();
