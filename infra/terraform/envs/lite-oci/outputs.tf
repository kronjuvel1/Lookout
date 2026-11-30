output "public_ip" {
  description = "Server address."
  value       = oci_core_instance.this.public_ip
}

output "lookout_url" {
  description = "The live link (ready a few minutes after the server boots)."
  value       = "${var.tls == "none" ? "http" : "https"}://${var.domain != "" ? var.domain : "${replace(oci_core_instance.this.public_ip, ".", "-")}.sslip.io"}"
}

output "grafana_url" {
  description = "Public read-only Grafana."
  value       = "${var.tls == "none" ? "http" : "https"}://grafana.${var.domain != "" ? var.domain : "${replace(oci_core_instance.this.public_ip, ".", "-")}.sslip.io"}"
}

output "ssh" {
  description = "Log in, then: sudo tail -f /var/log/lookout-bootstrap.log"
  value       = "ssh ubuntu@${oci_core_instance.this.public_ip}"
}
