# Computes reference results for examples/example.txt with the R packages Benchmarking and deaR.
# Three inputs are set to 0, so that DMUs with zeros are covered as well.
#
# Both packages are independent of EMS and solve their LPs with lp_solve instead of HiGHS.
# Every key of the result reads "package | technology distance orientation | scenario".
#
# Left out, because the packages compute something else than EMS:
# - deaR, superefficiency: zeros in the data are replaced by 1% of the smallest positive value.
# - Benchmarking, additive model: slacks are rescaled before they are added up.
# - Benchmarking, FDH input-oriented: no score for DMUs with a zero input. These are null.
#
# Usage: Rscript make_r_reference.R > r-packages.json
suppressWarnings(suppressPackageStartupMessages({
  library(Benchmarking)
  library(deaR)
  library(jsonlite)
}))

folder <- dirname(sub("^--file=", "", grep("^--file=", commandArgs(), value = TRUE)))
example <- read.delim(file.path(folder, "../../examples/example.txt"), row.names = 1, check.names = FALSE)
example[c("F5", "F18", "F33"), 3] <- 0 # clients {I}
# Division by the column means, as in EMS: scores do not change, slacks become comparable.
unit <- colMeans(example)
scaled <- sweep(as.matrix(example), 2, unit, "/")
X <- scaled[, 1:3]
Y <- scaled[, 4:5]
n <- nrow(X)

RTS <- c(CRS = "crs", VRS = "vrs", NIRS = "nirs", NDRS = "ndrs")
BENCHMARKING_RTS <- c(CRS = "crs", VRS = "vrs", NIRS = "drs", NDRS = "irs", FDH = "fdh")
result <- list()
add <- function(package, model, scenario, values) {
  values[!is.finite(values)] <- NA
  result[[paste(package, model, scenario, sep = " | ")]] <<- signif(unname(values), 10)
}

# ---------- Benchmarking ----------

for (technology in names(BENCHMARKING_RTS)) {
  rts <- BENCHMARKING_RTS[[technology]]
  for (orientation in c("IN", "OUT")) {
    model <- paste(technology, "RAD", orientation)
    side <- tolower(orientation)
    result_plain <- dea(X, Y, RTS = rts, ORIENTATION = side)
    add("Benchmarking", model, "plain", eff(result_plain))
    add("Benchmarking", model, "superefficiency", eff(sdea(X, Y, RTS = rts, ORIENTATION = side)))
    if (technology == "FDH") next
    slacks <- slack(X, Y, result_plain)
    add("Benchmarking", model, "slack sum", rowSums(cbind(slacks$sx, slacks$sy)))
    # Weights restrictions: 0.5 <= p_i / p_1 <= 2 for inputs 2 and 3, 0.5 <= q_2 / q_1 <= 2
    ratios <- matrix(c(0.5, 2), nrow = 3, ncol = 2, byrow = TRUE)
    add("Benchmarking", model, "weight ratios", dea.dual(X, Y, RTS = rts, ORIENTATION = side, DUAL = ratios)$eff)
  }
}

# ---------- deaR ----------

deadata <- function(...) make_deadata(inputs = t(X), outputs = t(Y), ...)
plain <- deadata()
some_fixed <- deadata(nd_inputs = 3, nd_outputs = 2) # clients {IN}, satisfaction {ON}
per_dmu <- function(model, value) sapply(model$DMU, function(d) if (is.list(d)) value(d) else NA)
score <- function(model) as.numeric(efficiencies(model))
slack_sum <- function(model) per_dmu(model, function(d) sum(d$slack_input, d$slack_output))
# Slacks are weighted so that the sum is in the units of the data file.
additive_score <- function(...)
  per_dmu(model_additive(plain, weight_slack_i = unit[1:3], weight_slack_o = unit[4:5], ...), function(d) d$objval)
# EMS averages over positive values only, because a proportional change of 0 has no effect.
average <- function(model, values) sapply(1:n, function(o) mean(model$DMU[[o]]$efficiency[values[o, ] > 0]))

for (technology in names(RTS)) {
  rts <- RTS[[technology]]
  for (orientation in c("IN", "OUT")) {
    model <- paste(technology, "RAD", orientation)
    side <- c(IN = "io", OUT = "oo")[[orientation]]
    add("deaR", model, "plain", score(model_basic(plain, orientation = side, rts = rts)))
    add("deaR", model, "nondiscretionary", score(model_basic(some_fixed, orientation = side, rts = rts)))
    add("deaR", model, "slack sum", slack_sum(model_basic(plain, orientation = side, rts = rts)))
    # Färe-Lovell efficiency is what EMS calls maxAverage.
    add("deaR", paste(technology, "MAXAVG", orientation), "plain",
        average(model_nonradial(plain, orientation = side, rts = rts), if (orientation == "IN") X else Y))
    add("deaR", paste(technology, "ADD", orientation), "plain", additive_score(orientation = side, rts = rts))
  }
  add("deaR", paste(technology, "RAD NON"), "plain",
      per_dmu(model_basic(plain, orientation = "dir", rts = rts), function(d) d$beta))
  add("deaR", paste(technology, "ADD NON"), "plain", additive_score(rts = rts))
}
for (orientation in c("IN", "OUT")) {
  side <- c(IN = "io", OUT = "oo")[[orientation]]
  add("deaR", paste("FDH RAD", orientation), "plain", score(model_fdh(plain, orientation = side)))
}

# Malmquist: the 48 DMUs taken as 16 DMUs in 3 periods
periods <- lapply(split(1:n, rep(1:3, each = 16)), function(rows)
  suppressWarnings(make_deadata(inputs = t(unname(X[rows, ])), outputs = t(unname(Y[rows, ])))))
for (orientation in c("IN", "OUT")) {
  index <- malmquist_index(periods, orientation = c(IN = "io", OUT = "oo")[[orientation]], rts = "crs")$mi
  add("deaR", paste("CRS RAD", orientation), "malmquist", as.vector(t(as.matrix(index))))
}

lines <- sapply(names(result), function(name) paste0(toJSON(name, auto_unbox = TRUE), ": ", toJSON(result[[name]], digits = NA, na = "null")))
cat("{", paste(lines, collapse = ",\n"), "}\n", sep = "")
