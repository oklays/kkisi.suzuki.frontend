# Legacy endpoint inventory

Evidence: deployed `application/controllers/Purchase.php` and `Purchase_return.php`, fetched over SSH on 2026-12-09 WIB. Constructor calls `load_global()`; this is login protection, not an action permission or company ownership check. No endpoint was invoked to write production data. Public methods below are default CodeIgniter routes; helpers are not necessarily linked UI actions.

| Controller / method | Source line | Explicit permission in method |
|---|---:|---|
| `Purchase/__construct` | 5 | None in method; constructor login only |
| `Purchase/index` | 11 | purchase_view |
| `Purchase/konsinyasi` | 19 | purchase_view |
| `Purchase/add` | 26 | purchase_add |
| `Purchase/add_konsinyasi` | 34 | purchase_edit |
| `Purchase/purchase_save_and_update` | 43 | None in method; constructor login only |
| `Purchase/purchase_save_and_update_konsinyasi` | 55 | None in method; constructor login only |
| `Purchase/update` | 67 | purchase_edit |
| `Purchase/get_json_items_details` | 77 | None in method; constructor login only |
| `Purchase/newsupplier` | 113 | None in method; constructor login only |
| `Purchase/ajax_list` | 134 | purchase_view, purchase_edit, purchase_payment_view, purchase_payment_add, purchase_add, purchase_return, purchase_delete |
| `Purchase/ajax_list_detail` | 260 | None in method; constructor login only |
| `Purchase/add_ajax` | 266 | None in method; constructor login only |
| `Purchase/add_ajax_konsinyasi` | 351 | None in method; constructor login only |
| `Purchase/ajax_list_konsinyasi` | 427 | purchase_view, purchase_edit, purchase_payment_view, purchase_payment_add, purchase_add, purchase_return, purchase_delete |
| `Purchase/delete_purchase` | 577 | purchase_delete |
| `Purchase/multi_delete` | 583 | purchase_delete |
| `Purchase/search_item` | 591 | None in method; constructor login only |
| `Purchase/find_item_details` | 596 | None in method; constructor login only |
| `Purchase/invoice` | 605 | purchase_add, purchase_edit |
| `Purchase/invoice_konsinyasi` | 615 | purchase_add, purchase_edit |
| `Purchase/print_invoice` | 628 | purchase_add, purchase_edit |
| `Purchase/print_rr` | 657 | purchase_add, purchase_edit |
| `Purchase/pdf_konsinyasi` | 688 | purchase_add, purchase_edit |
| `Purchase/barcode_image` | 721 | None in method; constructor login only |
| `Purchase/return_row_with_data` | 727 | None in method; constructor login only |
| `Purchase/return_row_with_data_konsinyasi` | 732 | None in method; constructor login only |
| `Purchase/return_purchase_list` | 735 | None in method; constructor login only |
| `Purchase/delete_payment` | 738 | purchase_payment_delete |
| `Purchase/show_pay_now_modal` | 743 | purchase_view |
| `Purchase/save_payment` | 749 | purchase_add |
| `Purchase/view_payments_modal` | 754 | purchase_view |
| `Purchase/ajax_edit_barang` | 760 | None in method; constructor login only |
| `Purchase/update_qty` | 791 | None in method; constructor login only |
| `Purchase/update_po` | 885 | None in method; constructor login only |
| `Purchase/update_tax_faktur` | 917 | None in method; constructor login only |
| `Purchase/ajax_detail` | 930 | None in method; constructor login only |
| `Purchase/save_supplier` | 937 | None in method; constructor login only |
| `Purchase/load_jml_item` | 997 | None in method; constructor login only |
| `Purchase/get_dash_total` | 1024 | None in method; constructor login only |
| `Purchase/ajax_delete_item` | 1030 | None in method; constructor login only |
| `Purchase_return/__construct` | 5 | None in method; constructor login only |
| `Purchase_return/index` | 10 | purchase_return_view |
| `Purchase_return/konsinyasi` | 18 | purchase_return_view |
| `Purchase_return/create` | 25 | purchase_return_add |
| `Purchase_return/add` | 34 | purchase_return_edit |
| `Purchase_return/add_konsinyasi` | 58 | purchase_return_edit |
| `Purchase_return/purchase_save_and_update` | 82 | None in method; constructor login only |
| `Purchase_return/purchase_save_and_update_konsinyasi` | 94 | None in method; constructor login only |
| `Purchase_return/edit` | 105 | purchase_return_edit |
| `Purchase_return/edit_konsinyasi` | 116 | purchase_return_edit |
| `Purchase_return/newsupplier` | 127 | None in method; constructor login only |
| `Purchase_return/ajax_list` | 150 | purchase_return_view, purchase_return_edit, purchase_return_payment_add, purchase_return_add, purchase_return_delete |
| `Purchase_return/ajax_list_konsinyasi` | 252 | purchase_return_view, purchase_return_edit, purchase_return_payment_add, purchase_return_add, purchase_return_delete |
| `Purchase_return/delete_return` | 353 | purchase_return_delete |
| `Purchase_return/multi_delete` | 359 | purchase_return_delete |
| `Purchase_return/invoice_konsinyasi` | 364 | purchase_add, purchase_edit |
| `Purchase_return/search_item` | 377 | None in method; constructor login only |
| `Purchase_return/find_item_details` | 382 | None in method; constructor login only |
| `Purchase_return/invoice` | 390 | purchase_return_add, purchase_return_edit |
| `Purchase_return/print_invoice` | 403 | purchase_return_add, purchase_return_edit |
| `Purchase_return/pdf` | 413 | purchase_return_add, purchase_return_edit |
| `Purchase_return/barcode_image` | 445 | None in method; constructor login only |
| `Purchase_return/return_row_with_data` | 451 | None in method; constructor login only |
| `Purchase_return/return_row_with_data_konsinyasi` | 456 | None in method; constructor login only |
| `Purchase_return/return_purchase_list` | 460 | None in method; constructor login only |
| `Purchase_return/return_purchase_list_konsinyasi` | 463 | None in method; constructor login only |
| `Purchase_return/purchase_list` | 468 | None in method; constructor login only |
| `Purchase_return/purchase_list_konsinyasi` | 471 | None in method; constructor login only |
| `Purchase_return/delete_payment` | 474 | purchase_return_payment_delete |
| `Purchase_return/show_pay_now_modal` | 480 | purchase_return_view |
| `Purchase_return/save_payment` | 486 | purchase_return_add |
| `Purchase_return/view_payments_modal` | 491 | purchase_return_view |
