/* The app's version, shown in the page header as "Version x.y.z".
 * Leave this as "dev": the deploy workflow stamps the real number into the copy it uploads, worked out by
 * tools/next_version.sh from the commit messages since the last vX.Y.Z tag (see README, "Versioning"). */
var TB = typeof TB !== "undefined" ? TB : {};
TB.VERSION = "dev";
