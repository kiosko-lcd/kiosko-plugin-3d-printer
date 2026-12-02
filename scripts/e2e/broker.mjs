// A real MQTT broker (Aedes) for the plugin's MQTT client: user bblp, one access code.
import { Aedes } from 'aedes';
import { createServer } from 'node:net';
const broker = await Aedes.createBroker({
  authenticate: (client, user, pass, done) => done(null, user === 'bblp' && String(pass) === '12345678'),
});
broker.on('publish', (p, c) => { if (c) console.log('publish', p.topic, String(p.payload).slice(0, 80)); });
broker.on('subscribe', (s, c) => console.log('subscribe', s.map((x) => x.topic).join(',')));
createServer(broker.handle).listen(1883, () => console.log('listening'));
