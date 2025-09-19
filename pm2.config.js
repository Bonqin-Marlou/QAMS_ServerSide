module.exports = {
  apps: [
    {
      name: "qams",
      script: "src/index.js",
      watch: true,
      ignore_watch: ["src/data", "src/routes/Transactions"],
      autorestart: true,
      restart_delay: 5000,
      max_restarts: 10,
      error_file: "./logs/error.log",
      out_file: "./logs/out.log",
      log_date_format: "YYYY-MM-DD HH:mm:ss",
    },
  ],
};
