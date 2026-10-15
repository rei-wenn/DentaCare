// Boots the shared header/footer with zero external dependencies.
// Loaded as its own <script> tag BEFORE script.js so the nav, auth buttons,
// and footer render even if the Supabase CDN is unreachable.
import { renderLayout } from './layout.js';

renderLayout();
