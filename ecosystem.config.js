// ecosystem.config.js
// PERBAIKAN: Path 'script' sekarang relatif terhadap 'cwd'

module.exports = {
  apps: [
    {
      name: 'Redis',
      script: 'redis-server',
      args: '--port 6379',
      restart_delay: 5000
    },
    {
      name: 'Transport-L1',
      // PERBAIKAN: Path 'script' diubah
      script: './connection.js', 
      cwd: './synaptic-transport-layer/', // Konteks direktori benar
      watch: false,
      interpreter: 'node',
      env: {
        "NODE_ENV": "production"
      }
    },
    {
      name: 'Orchestrator-L2',
      // PERBAIKAN: Path 'script' diubah
      script: './orchestrator.js', 
      cwd: './synaptic-orchestrator/', // Konteks direktori benar
      watch: false,
      interpreter: 'node',
      env: {
        "NODE_ENV": "production"
      }
    },
    {
      name: 'Core-L3',
      // PERBAIKAN: Path 'script' diubah
      script: './core.js', 
      cwd: './synaptic-core/', // Konteks direktori benar
      watch: false,
      interpreter: 'node',
      env: {
        "NODE_ENV": "production"
      }
    }
  ]
};