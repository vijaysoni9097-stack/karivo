use anyhow::{bail, ensure, Result};

pub fn parse_units(value: &str, scale: u32) -> Result<i64> {
    let value = value.trim();
    ensure!(
        !value.is_empty() && value.len() <= 24,
        "Enter a valid positive decimal number."
    );
    let parts: Vec<&str> = value.split('.').collect();
    ensure!(
        parts.len() <= 2 && !parts[0].is_empty(),
        "Enter a valid decimal number."
    );
    ensure!(
        parts[0].bytes().all(|b| b.is_ascii_digit()),
        "Enter a valid decimal number."
    );
    let fraction = parts.get(1).copied().unwrap_or("");
    if parts.len() == 2 && fraction.is_empty() {
        bail!("Enter digits after the decimal point.");
    }
    ensure!(
        fraction.len() <= scale as usize && fraction.bytes().all(|b| b.is_ascii_digit()),
        "Use at most {scale} decimal places."
    );
    let whole: i64 = parts[0].parse()?;
    let fractional: i64 = if fraction.is_empty() {
        0
    } else {
        fraction.parse()?
    };
    whole
        .checked_mul(10_i64.pow(scale))
        .and_then(|n| n.checked_add(fractional * 10_i64.pow(scale - fraction.len() as u32)))
        .ok_or_else(|| anyhow::anyhow!("Number is too large."))
}

pub fn format_units(value: i64, scale: u32) -> String {
    if value < 0 {
        return format!(
            "-{}",
            format_units(
                value.checked_abs().expect("bounded business amounts"),
                scale
            )
        );
    }
    let divisor = 10_i64.pow(scale);
    let raw = format!(
        "{}.{:0width$}",
        value / divisor,
        value % divisor,
        width = scale as usize
    );
    if scale == 2 {
        raw
    } else {
        raw.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

pub fn signed_units(value: &str, scale: u32) -> Result<i64> {
    let value = value.trim();
    if let Some(positive) = value.strip_prefix('-') {
        Ok(-parse_units(positive, scale)?)
    } else {
        parse_units(value.strip_prefix('+').unwrap_or(value), scale)
    }
}

pub fn tax_amounts(taxable: i64, rate: &str, interstate: bool) -> Result<(i64, i64, i64)> {
    let rate = parse_units(rate, 2)?;
    ensure!(rate <= 10000, "GST rate must be between 0 and 100%.");
    let round = |denominator: i128| -> Result<i64> {
        Ok(i64::try_from(
            (i128::from(taxable) * i128::from(rate) + denominator / 2) / denominator,
        )?)
    };
    if interstate {
        Ok((0, 0, round(10000)?))
    } else {
        let half = round(20000)?;
        Ok((half, half, 0))
    }
}

#[derive(Debug)]
pub struct Calculation {
    pub weight: i64,
    pub purity: i64,
    pub fine: i64,
    pub rate: i64,
    pub value: i64,
}

pub fn weight_and_purity(weight: &str, purity: &str) -> Result<(i64, i64)> {
    let weight = parse_units(weight, 3)?;
    let purity = parse_units(purity, 3)?;
    ensure!(
        weight > 0 && weight <= 1_000_000_000,
        "Weight must be between 0.001 and 1,000,000 g."
    );
    ensure!(
        purity > 0 && purity <= 100_000,
        "Tunch must be greater than 0 and at most 100%."
    );
    Ok((weight, purity))
}

pub fn rate_units(amount: &str) -> Result<i64> {
    let rate = parse_units(amount, 2)?;
    ensure!(
        rate > 0 && rate <= 1_000_000_000,
        "Rate must be between 0.01 and 10,000,000 per gram."
    );
    Ok(rate)
}

pub fn calculate(weight: &str, purity: &str, rate: i64) -> Result<Calculation> {
    let (weight, purity) = weight_and_purity(weight, purity)?;
    ensure!(rate > 0 && rate <= 1_000_000_000, "Invalid daily rate.");
    let fine = weight * purity;
    let value = i64::try_from((i128::from(fine) * i128::from(rate) + 50_000_000) / 100_000_000)?;
    Ok(Calculation {
        weight,
        purity,
        fine,
        rate,
        value,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_fine_metal_value_and_rounding() {
        let result = calculate("10", "50", 600_000).unwrap();
        assert_eq!(format_units(result.fine, 8), "5");
        assert_eq!(format_units(result.value, 2), "30000.00");
        assert_eq!(calculate("0.001", "50", 1000).unwrap().value, 1);
        assert_eq!(calculate("0.001", "49.999", 1000).unwrap().value, 0);
        assert_eq!(calculate("0.001", "0.001", 100_000_000).unwrap().fine, 1);
    }
    #[test]
    fn rejects_invalid_inputs_without_float_conversion() {
        for value in [
            "",
            "-1",
            "NaN",
            "1e3",
            "1.0001",
            "1.",
            ".1",
            "999999999999999999999999",
        ] {
            assert!(calculate(value, "50", 600_000).is_err(), "accepted {value}");
        }
        assert!(calculate("10", "100.001", 600_000).is_err());
        assert!(calculate("0", "50", 600_000).is_err());
    }
}
