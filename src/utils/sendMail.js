const nodemailer = require("nodemailer");

let transporter = nodemailer.createTransport({
  service: "gmail",
  host: "smtp.gmail.com",
  port: 465,
  auth: {
    user: "marlou.bonuquin27@gmail.com",
    pass: "gubciexrgnzdevmz",
  },
});

console.log("Email User:", transporter.options.auth.user);
console.log("Email Password:", transporter.options.auth.pass);

// Send email function
const sendMail = (mailOptions) => {
  transporter.sendMail(mailOptions, (error, info) => {
    if (error) {
      console.error("Error sending email:", error);
    } else {
      console.log("Email sent: " + info.response);
    }
  });
};

module.exports = { sendMail };
