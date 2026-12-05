const https = require('https');
const token = 'li4UZtRkdNQFsLzDBakOqBvfXaAjJVqqzEz8vIVYfk73cK0J';
const deploymentId = 'dpl_6HQKwJQULJzP6HYAKpsqvrpATCSc';

const req = https.request({
  hostname: 'api.vercel.com',
  port: 443,
  path: `/v13/deployments/${deploymentId}`,
  method: 'GET',
  headers: { Authorization: `Bearer ${token}` }
}, (res) => {
  let body = '';
  res.on('data', (chunk) => body += chunk);
  res.on('end', () => {
    try {
      const data = JSON.parse(body);
      if (data.events) {
        console.log('Build Events:');
        data.events.forEach(e => {
          console.log(`[${new Date(e.timestamp).toISOString()}] ${e.type}: ${e.message}`);
        });
      } else {
        console.log('Response:', body.substring(0, 2000));
      }
    } catch (e) {
      console.log('Raw response:', body.substring(0, 2000));
    }
  });
});
req.on('error', (e) => console.error(e.message));
req.end();