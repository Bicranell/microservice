const express = require("express");
const cors = require("cors");
const productRoutes = require("./routes/productRoutes");

const app = express();

app.use(cors());
app.use(express.json({ limit: "20mb" }));
app.use((req, res, next) => {
  console.log(
    "x-user-id:",
    req.headers["x-user-id"],
    "| x-user-role:",
    req.headers["x-user-role"],
    "| authorization:",
    req.headers["authorization"],
  );
  next();
});
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    service: "product-service",
  });
});

app.use("/products", productRoutes);

app.use((req, res) => {
  res.status(404).json({
    message: "Endpoint tidak dikenal",
  });
});

module.exports = app;
