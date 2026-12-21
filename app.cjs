// Start file for cPanel's "Setup Node.js App" (Passenger / LiteSpeed), which loads it with require().
// It makes sure the app runs from its own folder, then starts the real server (an ES module).
process.chdir(__dirname);
import('./server.js').catch((error) => {
  console.error('COCOCE could not start:', error);
  process.exit(1);
});
